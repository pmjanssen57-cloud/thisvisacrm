import agreementDraftState from '../../public/agreement-draft-state.js';
import {AUTO_REPLY_TEMPLATES} from '../../src/form-auto-replies.mjs';
import {autoReplyAdmin} from './_form-auto-replies.mjs';
import agreementAdviserContent from '../../public/agreement-adviser-content.js';
import {upgradeAgreementDrafts} from './_agreement-draft-upgrade.mjs';
import { JOURNEY_EMAIL_TEMPLATES } from './_intake-journey.mjs';
import { validateApprovalEdit } from './_intake-pathways.mjs';
import { ensureFollowupSchema, followupOperations } from './_seminar-followup.mjs';
import { seminarOperations, dispatchReminders } from './_seminar-reminders.mjs';
import { studioLibrary } from './_studio-library.mjs';
import { websiteStudio } from './_website-studio.mjs';
import { readEmployerQueue, processEmployerQuestionnaire, downloadEmployerUpload, saveEmployerQuestionnaireReview } from './_employer-questionnaires.mjs';
import { getDatabase } from '@netlify/database';
import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';
import { getUser } from '@netlify/identity';
import { CRM_REFERENCE_STORE, readCacheJson, writeCacheJson, deleteCacheKey } from './_runtime-cache.mjs';
import { readNotificationRecipientSettings, saveNotificationRecipientSettings } from './_notification-recipients.mjs';

const STAGE_TEMPLATES = [
  { id: 'instruction-sent', label: 'Instruction Sent', mandatory: true, sortOrder: 1 },
  { id: 'documentation-gathering', label: 'Documentation Gathering', mandatory: true, sortOrder: 2 },
  { id: 'iqa-ready', label: 'IQA Ready', mandatory: false, sortOrder: 3 },
  { id: 'visitor-visa-ready', label: 'Visitor Visa Ready', mandatory: false, sortOrder: 4 },
  { id: 'work-visa-ready', label: 'Work Visa Ready', mandatory: false, sortOrder: 5 },
  { id: 'family-temporary-visas-ready', label: 'Family Temporary Visas Ready', mandatory: false, sortOrder: 6 },
  { id: 'residence-ready', label: 'Residence Ready', mandatory: false, sortOrder: 7 },
  { id: 'residence-approved', label: 'Residence Approved', mandatory: false, sortOrder: 8 },
];

const STAGE_KEY_ALIASES = {
  'instructions-sent': 'instruction-sent',
  'visitor-visa-lodged': 'visitor-visa-ready',
  'work-visa-lodged': 'work-visa-ready',
  'family-temporary-visas-lodged': 'family-temporary-visas-ready',
  'residence-lodged': 'residence-ready',
  'residence-approved-finalised': 'residence-approved',
};
const CASE_TYPES = [
  'SMC Residence - Green List',
  'SMC Residence - Points',
  'Partner Residence',
  'Parent Residence',
  'Parent Retirement',
  'Active Investor',
  'AEWV Only',
  'Visitor Visa',
  'Partner WV Only',
  'Specific Purpose Work Visa',
  'Citizenship',
  'Permanent Residence',
  'Student Visa (Intl)',
];

const DEADLINE_TYPES = [
  'Visa Expiry Date',
  'Medical Expiry Date',
  'Police Clearance Expiry Date',
  'PPI Response Date',
  'Filing Deadline Date',
];

const APPOINTMENT_TYPES = ['Client meeting', 'Adviser review', 'Lodgement target', 'Document follow-up', 'INZ call', 'Billing follow-up', 'Internal review', 'Other'];

const DOCUMENT_CHECKLIST_TEMPLATES = [
  { id: 'passports', name: 'Passports' },
  { id: 'passport-photos', name: 'Passport photos' },
  { id: 'birth-certificates', name: 'Birth certificates' },
  { id: 'marriage-certificate', name: 'Marriage certificate' },
  { id: 'relationship-evidence', name: 'Relationship evidence' },
  { id: 'work-experience', name: 'Work experience' },
  { id: 'qualifications', name: 'Qualifications' },
  { id: 'custody-documents', name: 'Custody documents' },
  { id: 'medical-certificate', name: 'Medical certificate' },
  { id: 'chest-xray', name: 'Chest X-ray' },
  { id: 'police-clearances', name: 'Police Clearances' },
];

const LIBRARY_ENTRY_TYPES = ['Policy', 'Form'];
const LIBRARY_STATUSES = ['Current', 'Watch', 'Superseded', 'Archived', 'Acceptable until'];
const LIBRARY_CATEGORIES = ['Work', 'Residence', 'Family', 'Student', 'Visitor', 'Investor', 'Health', 'Character', 'Compliance', 'Forms', 'General'];
const INTAKE_STATUSES = ['New', 'Contacted', 'Converted', 'Spam / Duplicate'];
const INTAKE_ARCHIVE_STATUS = 'Archived';
const MAX_BULK_INTAKE_ARCHIVE = 50;
const SEMINAR_STATUSES = ['Active', 'Closed'];
const SEMINAR_REGISTRATION_STATUSES = ['New', 'Approved', 'Declined', 'Spam / Duplicate', 'Archived'];
const PORTAL_RESOURCE_KEYS = ['jobSearchCv', 'lifeInNz', 'usefulLinks', 'relocationResources'];
const PORTAL_DOCUMENT_STORE = 'client-portal-documents';
const INTAKE_UPLOAD_STORE = 'intake-uploads';
const COMMERCIAL_DOCUMENT_STORE = 'commercial-documents';
const CRM_ADVISER_CACHE_KEY = 'advisers-v1';
const CRM_EMAIL_TEMPLATE_CACHE_KEY = 'email-templates-v2-auto-replies';
const CRM_INSTRUCTION_LIBRARY_CACHE_KEY = 'instruction-template-library-v1';
const CRM_AGREEMENT_LIBRARY_CACHE_KEY = 'agreement-template-library-v1';
const CRM_CONSULTATION_TYPE_CACHE_KEY = 'consultation-types-v1';
const CONSULTATION_BOOKING_STATUSES = ['Reserved', 'Confirmed', 'Cancelled', 'Completed', 'No-show'];
const CONSULTATION_LINK_STATUSES = ['Active', 'Used', 'Expired', 'Cancelled'];
const DEFAULT_CONSULTATION_TYPES = [
  { name: 'Free 15-minute consultation', durationMinutes: 15, priceNzd: 0, paid: false, description: 'A brief preliminary call to discuss the enquiry and next steps.', active: true, sortOrder: 1, bufferMinutes: 15 },
  { name: 'Paid 60-minute consultation', durationMinutes: 60, priceNzd: 400, paid: true, description: 'A detailed immigration consultation. Payment is handled manually at this stage.', active: true, sortOrder: 2, bufferMinutes: 15 },
];

const DEFAULT_EMAIL_TEMPLATES = [
  ...AUTO_REPLY_TEMPLATES,
  ...JOURNEY_EMAIL_TEMPLATES,
  {
    key: 'contact_intake_invite',
    name: 'Contact form - assessment invite',
    description: 'Sent from a contact-form card when a good enquiry should complete the full assessment form.',
    subject: 'Next step: please complete our full immigration assessment form',
    bodyText: `Hi {{firstName}},

Thank you for contacting Turner Hopkins Immigration Specialists.

Based on the information you have sent through, the best next step is for you to complete our full immigration assessment form. This gives us the details we need to properly consider your circumstances and identify the most suitable visa pathway.

You can complete the assessment form here: {{assessmentFormUrl}}

Once we receive your completed form, one of our team will review the information and come back to you about the next steps.

Please include as much detail as you can, especially around your current visa situation, immigration goal, employment, qualifications, partnership/family circumstances, and any health or character matters that may be relevant.

Kind regards,`,
    placeholders: ['firstName', 'assessmentFormUrl'],
  },
  {
    key: 'contact_unable_to_assist',
    name: 'Contact form - unable to assist',
    description: 'Sent from a contact-form card when Turner Hopkins is unable to assist with the enquiry.',
    subject: 'Your enquiry to Turner Hopkins Immigration Specialists',
    bodyText: `Hi {{firstName}},

Thank you for contacting Turner Hopkins Immigration Specialists and for taking the time to provide information about your circumstances.

We have reviewed your enquiry. Based on the information provided, we do not believe we are able to assist you with this matter at this stage.

This response is based only on the limited information included in your initial enquiry and is not a full immigration assessment or immigration advice. You may wish to seek advice from another licensed immigration adviser or lawyer if you would like your circumstances considered further.

We appreciate you getting in touch and wish you all the best.

Kind regards,`,
    placeholders: ['firstName', 'applicantName'],
  },
  {
    key: 'intake_approve',
    name: 'Assessment form - next steps',
    description: 'Sent when a full assessment/intake form appears suitable for a consultation or further advice.',
    subject: 'Turner Hopkins assessment questionnaire - next steps for {{applicantName}}',
    bodyText: `Dear {{firstName}},

Thank you for completing our online assessment questionnaire, which we have now received and reviewed, along with your CV and attachments.

It does appear, based on the information you have provided, that there is potentially a pathway available to you under one of our skilled migrant pathways, however this would be dependent on several things including the following:

• A review of your information to explore the various details including your skills and experience and the need for those to be assessed here in NZ, your employability and potential earnings as well as your personal data and health and character details.
• Establishing the timelines involved and how each step fits together - this includes discussing, the documentation required, the criteria you need to meet and a road map as to how all of these steps will fit together.
• Discussing the process to secure an offer of skilled employment in New Zealand to qualify under one of our various skilled migration pathways (most application pathways are dependent on being able to secure the right kind of employment in New Zealand).

For us to be able to outline this process in detail, including the steps mentioned above, as well as being able to establish the right strategy for you, we would need to book you in for a one-to-one consultation.

This consultation process will allow us to work through your information in greater detail, ask some additional questions and then outline a clear pathway for you and your family (if applicable) to make the move. It also gives you an opportunity to ask questions of me and for us to explore the process together, so you can make an informed decision as to whether to proceed further.

We have two options available for the consultation process:

• A brief 15-minute overview (at no charge) of the process via Teams or Zoom, which will give you a very basic summary as to your eligibility. We stick to a very strict 15-minute timeframe for these discussions.
• A more detailed assessment over Teams or Zoom, usually lasting for at least an hour, during which we map out the process for you and explain the various steps, costs and timelines. This assessment comes with a charge of NZD$400.00, which can be paid online.

Moving to another country is a complex process, particularly in the current environment as the demand for Visas and opportunities in New Zealand continues to increase. If you are seriously considering the move, then having a well laid out plan is vital.

If you wish to move ahead, you can book a consultation here: {{bookingLink}}

If you would prefer to email the consultant directly first, you can contact {{allocatedTo}}.

The booking page will show the currently available times for the adviser assigned to your assessment.

We look forward to hearing from you.`,
    placeholders: ['firstName', 'applicantName', 'allocatedTo', 'bookingLink', 'adviserEmail'],
  },
  {
    key: 'intake_decline',
    name: 'Assessment form - not suitable',
    description: 'Sent when a full assessment/intake form is not suitable for next steps.',
    subject: 'Turner Hopkins assessment questionnaire - {{applicantName}}',
    bodyText: `Hello {{firstName}},

Thank you for completing the Turner Hopkins assessment questionnaire.

We have reviewed the information you provided. Based on the details supplied, it does not look like we are the right fit to assist with an immigration pathway at this stage.

This is a preliminary response based on the questionnaire only, not a full immigration assessment. If your circumstances change, or if there is important information you think has not been captured, you are welcome to reply with those details and we can reconsider whether a consultation would be useful.`,
    placeholders: ['firstName', 'applicantName'],
  },
  {
    key: 'intake_cv_request',
    name: 'Assessment form - request missing CV',
    description: 'Sent from a full intake record when the applicant or partner CV has not been supplied.',
    subject: 'Please send us {{requestedDocuments}} for your assessment',
    bodyText: `Dear {{firstName}},

Thank you for completing the Turner Hopkins assessment questionnaire.

To help {{adviserName}} review your circumstances, please reply to this email with {{requestedDocuments}} attached. A current CV should include your recent employment history, key duties, qualifications and relevant experience.

Your reply will be directed to {{adviserName}} at {{adviserEmail}}. PDF or Word format is preferred.

Once the document is received, we can continue reviewing the information you have provided.

Kind regards,`,
    placeholders: ['firstName', 'applicantName', 'requestedDocuments', 'adviserName', 'adviserEmail'],
  },
  {
    key: 'intake_results_to_adviser',
    name: 'Assessment form - email results to adviser',
    description: 'Internal email sent manually from an intake record to its assigned adviser with the current questionnaire results.',
    subject: 'Intake results - {{applicantName}}',
    bodyText: `Hi {{adviserFirstName}},

A copy of the current intake results for {{applicantName}} is included below for ease of reference.

Applicant email: {{applicantEmail}}
Applicant phone: {{applicantPhone}}
CRM status: {{intakeStatus}}

{{summary}}

The live record remains the authoritative version and can be reviewed here: {{crmUrl}}`,
    bodyHtml: `<p>Hi {{adviserFirstName}},</p><p>A copy of the current intake results for <strong>{{applicantName}}</strong> is included below for ease of reference.</p><p><strong>Applicant email:</strong> {{applicantEmail}}<br><strong>Applicant phone:</strong> {{applicantPhone}}<br><strong>CRM status:</strong> {{intakeStatus}}</p>{{summaryHtml}}<p>The live record remains the authoritative version and can be reviewed here: <a href="{{crmUrl}}">Open THiS CRM</a></p>`,
    placeholders: ['adviserFirstName', 'adviserName', 'applicantName', 'applicantEmail', 'applicantPhone', 'intakeStatus', 'summary', 'summaryHtml', 'crmUrl'],
  },
  {
    key: 'seminar_approve',
    name: 'Seminar registration - approved',
    description: 'Sent when a seminar registration is approved from the CRM.',
    subject: 'Your Turner Hopkins seminar invitation',
    bodyText: `Hi {{firstName}},

Thank you for registering for our upcoming Turner Hopkins immigration seminar.

We are pleased to confirm that your registration has been approved. The seminar details are below:

Seminar: {{seminarTitle}}
Presenter: {{presenterName}}
New Zealand time: {{nzTime}}
Your local time: {{localTime}}

Zoom link: {{zoomLink}}
Zoom password: {{zoomPassword}}

Please keep these details handy and join a few minutes before the seminar is due to start.

Kind regards,`,
    placeholders: ['firstName', 'seminarTitle', 'presenterName', 'nzTime', 'localTime', 'zoomLink', 'zoomPassword'],
  },
  {
    key: 'seminar_decline',
    name: 'Seminar registration - declined',
    description: 'Sent when a seminar registration is declined from the CRM.',
    subject: 'Turner Hopkins seminar registration',
    bodyText: `Hi {{firstName}},

Thank you for registering your interest in our upcoming seminar.

After reviewing the information provided, we are not able to offer you a place in this session.

We appreciate your interest and wish you all the best.

Kind regards,`,
    placeholders: ['firstName'],
  },
  {
    key: 'seminar_new_registration',
    name: 'Seminar registration - internal notification',
    description: 'Internal notification sent when someone submits the public seminar registration form.',
    subject: 'New seminar registration: {{registrantFullName}}',
    bodyText: `A new seminar registration has been submitted.

Seminar: {{seminarTitle}}
Seminar date/time: {{seminarDateTime}}
Presenter: {{presenterName}}

Full name: {{registrantFullName}}
Email: {{registrantEmail}}
Date of birth: {{dateOfBirth}}
Citizenship: {{citizenshipCountry}}
Current country: {{residenceCountry}}
Timezone: {{registrantTimezone}}
Partnership status: {{partnershipStatus}}
Highest qualification: {{highestQualification}}
Current occupation: {{currentOccupation}}
English ability: {{englishAbility}}

Relevant work history:
{{workHistory}}

Health / character issues:
{{healthCharacterIssues}}

Submitted: {{submitted}}
Registration ID: {{registrationId}}

Please review this in THiS CRM > Enquiries & Intake > Seminar Registrations.`,
    placeholders: ['registrantFullName', 'registrantEmail', 'seminarTitle', 'seminarDateTime', 'presenterName', 'dateOfBirth', 'citizenshipCountry', 'residenceCountry', 'registrantTimezone', 'partnershipStatus', 'highestQualification', 'currentOccupation', 'englishAbility', 'workHistory', 'healthCharacterIssues', 'submitted', 'registrationId'],
  },
  {
    key: 'assessment_resume_link',
    name: 'Assessment form - continue later',
    description: 'Sent to an applicant when a partially completed assessment is saved for later.',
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
    key: 'assessment_incomplete_reminder',
    name: 'Assessment form - incomplete reminder',
    description: 'One-time reminder sent from the CRM to encourage an applicant to resume an incomplete assessment.',
    subject: 'A quick reminder to finish your Turner Hopkins assessment',
    bodyText: `Hi {{firstName}},

You recently started a Turner Hopkins immigration assessment and saved it before completing it.

You are currently {{progressPercent}}% through the assessment (step {{currentStep}} of 8), so you can pick up from where you left off rather than starting again.

Continue your assessment here:
{{resumeUrl}}

Your secure continuation link will remain available until {{expiresDate}}.

Completing the assessment gives our team the information we need to understand your circumstances and identify the most useful next step.

If your plans have changed or you no longer want to continue, you can simply ignore this email.

Kind regards,
Turner Hopkins Immigration Specialists`,
    placeholders: ['firstName', 'applicantName', 'resumeUrl', 'progressPercent', 'currentStep', 'expiresDate'],
  },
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
    key: 'feedback_internal_notification',
    name: 'Client feedback - internal notification',
    description: 'Internal notification sent when a client submits the public feedback form.',
    subject: 'New client feedback submitted - {{applicantName}}',
    bodyText: `New client feedback has been submitted through the Turner Hopkins Immigration website.

Client: {{applicantName}}
Email: {{email}}
Phone: {{phone}}
Adviser / team member: {{adviserName}}
Application type: {{applicationType}}
Submitted: {{submitted}}

Overall service rating: {{overallRating}}
Likely to recommend: {{recommendationRating}}
May contact client: {{permissionToContact}}
Permission to use comments: {{permissionToUseFeedback}}

What did we do well?
{{serviceStrengths}}

What could we improve?
{{improvementSuggestions}}

Please review this in THiS CRM > Enquiries & Intake > Feedback.`,
    placeholders: ['applicantName', 'email', 'phone', 'adviserName', 'applicationType', 'submitted', 'overallRating', 'recommendationRating', 'permissionToContact', 'permissionToUseFeedback', 'serviceStrengths', 'improvementSuggestions', 'feedbackId'],
  },
  {
    key: 'smc_calculator_result',
    name: 'SMC calculator - applicant result',
    description: 'Sent to the website user after they request their SMC work experience calculator result by email.',
    subject: 'Your SMC work experience estimate',
    bodyText: `Hello,

Thank you for using the Turner Hopkins Immigration Specialists SMC work experience calculator.

Your indicative result is below.

{{summary}}

Work periods entered:
{{workPeriods}}

Important note:
This calculator provides an indication only. It is not immigration advice, does not guarantee eligibility, and does not replace a full assessment of your evidence, ANZSCO substantial match, direct relevance, genuine employment, wage thresholds, or whether Immigration New Zealand would accept the claimed work experience.

If you would like our team to review your circumstances and map out a practical residence strategy, you can book a consultation here:
{{consultationLink}}

Turner Hopkins Immigration Specialists`,
    placeholders: ['recipientEmail', 'submitted', 'pathwayName', 'headline', 'statusLabel', 'applicationDate', 'summary', 'workPeriods', 'consultationLink', 'calculatorUrl'],
  },
  {
    key: 'smc_calculator_internal_notification',
    name: 'SMC calculator - internal notification',
    description: 'Internal notification sent when a website user emails themselves an SMC work experience calculator result.',
    subject: 'SMC calculator result emailed - {{recipientEmail}}',
    bodyText: `A website user has emailed themselves an SMC work experience calculator result.

Email: {{recipientEmail}}
Submitted: {{submitted}}
Calculator page: {{calculatorUrl}}

{{summary}}

Work periods entered:
{{workPeriods}}

No CRM enquiry record has been created for this calculator use. Follow up manually if appropriate.`,
    placeholders: ['recipientEmail', 'submitted', 'pathwayName', 'headline', 'statusLabel', 'applicationDate', 'summary', 'workPeriods', 'calculatorUrl'],
  },
  {
    key: 'agreement_issue',
    name: 'Agreement - secure review and acceptance',
    description: 'Sent to each required signatory when an agreement is issued from Agreement Studio.',
    subject: 'Your Turner Hopkins engagement agreement - {{agreementTitle}}',
    bodyText: `Dear {{firstName}},

We have prepared your engagement agreement for {{matter}}.

The agreement sets out the services we will provide, the professional and government fees, the payment stages, and the terms on which we will act for you.

Please review the agreement carefully using the secure link below. When you are comfortable with the content, you can confirm your acceptance and sign online. The process should only take a few minutes.

Review and accept agreement: {{agreementLink}}

What happens next
Open the agreement, check the services, fees and terms, then confirm your acceptance and sign online.

For security, this link will remain active until {{expiryDate}}.

If anything needs correcting, or you would like to discuss any part of the agreement, please reply to this email before accepting it.`,
    bodyHtml: `<p>Dear {{firstName}},</p><p>We have prepared your engagement agreement for <strong>{{matter}}</strong>.</p><p>The agreement sets out the services we will provide, the professional and government fees, the payment stages, and the terms on which we will act for you.</p><p>Please review the agreement carefully using the secure link below. When you are comfortable with the content, you can confirm your acceptance and sign online. The process should only take a few minutes.</p><p style="margin-top: 20px; margin-bottom: 20px;"><a href="{{agreementLink}}" style="background-color: #003736; color: #ffffff; font-weight: 700; padding: 12px 20px; text-decoration: none;">Review and accept agreement</a></p><p style="background-color: #f1faf7; padding: 12px 14px;"><strong>What happens next</strong><br>Open the agreement, check the services, fees and terms, then confirm your acceptance and sign online.</p><p style="font-size: 9pt; color: #52627a;">For security, this link will remain active until {{expiryDate}}.</p><p style="font-size: 9pt; color: #52627a;">If the button does not open, copy this secure link into your browser:<br><a href="{{agreementLink}}">{{agreementLink}}</a></p><p>If anything needs correcting, or you would like to discuss any part of the agreement, please reply to this email before accepting it.</p>`,
    placeholders: ['firstName', 'signatoryName', 'agreementTitle', 'matter', 'agreementLink', 'expiryDate', 'adviserName', 'adviserEmail'],
  },
  {
    key: 'portal_access',
    name: 'Client portal access',
    description: 'Sent when a client portal access code is created or refreshed.',
    subject: 'Your Turner Hopkins client portal access',
    bodyText: `Dear {{firstName}},

We have set up your Turner Hopkins client portal so you can view the latest information we have published about your application progress.

Portal link: {{portalLink}}
Login email / username: {{portalEmail}}
Access code: {{accessCode}}

The portal is a secure, read-only space where you can check application updates, view documents we have made available to you, and send notes or questions to your adviser.

We will continue to contact you by email as usual when we need anything further.`,
    placeholders: ['firstName', 'portalLink', 'portalEmail', 'accessCode'],
  },
];


export default async function crmRequestHandler(request, context = {}) {
  const method = String(request.method || 'GET').toUpperCase();
  const body = method === 'GET' || method === 'HEAD' ? '' : await request.text();
  const response = await handleCrmEvent({
    httpMethod: method,
    headers: Object.fromEntries(request.headers.entries()),
    body,
    context,
    rawUrl: request.url,
  });
  return new Response(response.body || '', {
    status: response.statusCode || 200,
    headers: response.headers || {},
  });
}

async function handleCrmEvent(event) {
  try {
    const method = event.httpMethod || 'GET';
    if (method === 'OPTIONS') return empty(204);

    const auth = await checkAuth(event);
    if (!auth.ok) return json({ error: 'Unauthorised. Enter the internal CRM access code.' }, 401);

    const requestBody = method === 'POST' && event.body ? JSON.parse(event.body) : {};
    const requestAction = requestBody.action || '';
    if (requestAction === 'getIntakeUpdates') {
      // Capture the cursor before reading so a submission that lands while this query is
      // running will be returned either now or on the next delta request, never missed.
      const refreshedAt = new Date().toISOString();
      const since = normaliseIntakeRefreshCursor(requestBody.since);
      const intakeEnquiries = since
        ? await readIntakeEnquiryUpdates(since)
        : await readIntakeEnquiries();
      const intakeDrafts = await readActiveIntakeDrafts();
      const employerQueue = await readEmployerQueue(db(), mapEmployerAccreditationQuestionnaire);
      return json({ ...employerQueue, intakeEnquiries, intakeDrafts, refreshedAt, mode: since ? 'delta' : 'full' });
    }

    await ensureSchema();
    const accessContext = await resolveCrmAccess(auth);
    if(method==='GET'||['getAgreementSet','getAgreementUpdates','saveAgreementSet','issueAgreementSet','saveAgreementTemplateLibrary'].includes(requestAction)||(requestAction==='studioBlockLibrary'&&requestBody.studio==='agreement')){
      const upgrade=await upgradeAgreementDrafts(db());
      if(upgrade.libraries)await invalidateCrmReference(CRM_AGREEMENT_LIBRARY_CACHE_KEY);
    }


    if (method === 'GET') {
      // Use a server-side intake cursor rather than the browser clock. Capturing this
      // before the full read makes the subsequent delta refresh race-safe.
      const intakeRefreshCursor = new Date().toISOString();
      const data = await readCrmData();
      return json({ ...data, intakeRefreshCursor, securityMode: auth.mode, authUser: serialiseIdentityUser(auth.user), accessContext });
    }

    if (method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    const body = requestBody;
    const action = requestAction;
    if(['getFormAutoReplies','saveFormAutoReplies','retryFailedFormAutoReplies'].includes(action)){
      requireAdminAccess(accessContext,'Automatic replies and office leave');
      return json(await autoReplyAdmin(db(),action,body,auth.user?.email||accessContext.adviserName||'CRM administrator'));
    }
    if (action === 'websiteStudio') return json(await websiteStudio(db(), accessContext, body, auth.user?.email || accessContext.adviserName || 'CRM administrator'));

    if (action === 'getAgreementUpdates') {
      const database = db();
      // Workspace refresh only needs list metadata. Large Studio snapshots are fetched
      // on demand when a specific agreement is opened.
      const rows = await database.sql`SELECT id, client_id, intake_id, adviser_id, title, app_type, status, standalone_label, recipient_email, created_by, updated_by, created_at, updated_at, issued_at, accepted_at, accepted_by, manual_status FROM agreement_sets ORDER BY updated_at DESC`;
      return json({ agreementSets: rows.map(mapAgreementSetFromDb), refreshedAt: new Date().toISOString() });
    }

    if (action === 'seed') {
      requireAdminAccess(accessContext, 'Seed sample data');
      await seedSampleData();
      await invalidateAllCrmReferences();
      return json({ ...(await readCrmData()), accessContext });
    }

    if (action === 'saveAdviser') {
      requireAdminAccess(accessContext, 'Adviser management');
      const adviser = await saveAdviser(body.adviser);
      await invalidateCrmReference(CRM_ADVISER_CACHE_KEY);
      const adviserRows = await db().sql`SELECT id, name, role, email, login_email, access_role, profile_photo_url, availability_status, phone, licence, active, preferences FROM advisers ORDER BY name ASC`;
      const advisers = adviserRows.map(mapAdviserFromDb);
      const refreshedAccessContext = await resolveCrmAccess(auth);
      return json({ adviser, advisers, accessContext: refreshedAccessContext });
    }

    if (action === 'deleteAdviser') {
      requireAdminAccess(accessContext, 'Adviser management');
      const deletedAdviserId = await deleteAdviser(body.adviserId, accessContext);
      await invalidateCrmReference(CRM_ADVISER_CACHE_KEY);
      const refreshedAccessContext = await resolveCrmAccess(auth);
      return json({ deletedAdviserId, accessContext: refreshedAccessContext });
    }

    if (action === 'saveNotificationRecipientSettings') {
      requireAdminAccess(accessContext, 'Notification recipient management');
      const actor = auth.user?.email || auth.user?.name || accessContext.adviserName || 'CRM administrator';
      const notificationRecipientSettings = await saveNotificationRecipientSettings(db(), body.settings || [], actor);
      return json({ notificationRecipientSettings });
    }

    if (action === 'saveMyPreferences') {
      if (!accessContext.adviserId) {
        const error = new Error('Your login is not mapped to an adviser profile, so personal view settings cannot be saved yet.');
        error.statusCode = 400;
        throw error;
      }
      const adviser = await saveAdviserPreferences(accessContext.adviserId, body.preferences);
      await invalidateCrmReference(CRM_ADVISER_CACHE_KEY);
      return json({ adviser, accessContext });
    }

    if (action === 'savePersonalTask') {
      const { personalTask, notification } = await savePersonalTask(body.task, accessContext, auth.user);
      return json({ personalTask, taskNotification: notification });
    }

    if (action === 'deletePersonalTask') {
      await deletePersonalTask(body.taskId, accessContext);
      return json({ deletedPersonalTaskId: body.taskId });
    }

    if (action === 'saveCalendarEntry') {
      const calendarEntry = await saveCalendarEntry(body.entry);
      return json({ calendarEntry });
    }

    if (action === 'deleteCalendarEntry') {
      await deleteCalendarEntry(body.entryId);
      return json({ deletedCalendarEntryId: body.entryId });
    }

    if (action === 'saveLibraryEntry') {
      const libraryEntry = await saveLibraryEntry(body.entry);
      return json({ libraryEntry });
    }

    if (action === 'deleteLibraryEntry') {
      await deleteLibraryEntry(body.entryId);
      return json({ deletedLibraryEntryId: body.entryId });
    }

    if (action === 'saveEmployerQuestionnaireReview') {
      await saveEmployerQuestionnaireReview(db(), body, auth.user?.email || accessContext.adviserName || 'CRM adviser');
      return json(await readEmployerQueue(db(), mapEmployerAccreditationQuestionnaire));
    }
    if (action === 'processEmployerQuestionnaire') {
      const result = await processEmployerQuestionnaire(db(), body, auth.user?.email || accessContext.adviserName || 'CRM adviser');
      const queue = await readEmployerQueue(db(), mapEmployerAccreditationQuestionnaire);
      return json({ ...queue, ...result, commercialClient: await readCommercialClientById(result.commercialClientId) });
    }
    if (action === 'downloadEmployerUpload') {
      return json({ upload: await downloadEmployerUpload(db(), body.questionnaireId, body.fileId) });
    }

    if (action === 'saveIntakeEnquiry') {
      const intakeEnquiry = await saveIntakeEnquiry(body.intake);
      return json({ intakeEnquiry });
    }

    if (action === 'archiveIntakeEnquiries') {
      const result = await archiveIntakeEnquiries(body.intakeIds || body.ids || [], auth.user);
      return json({ updatedIntakeEnquiries: result.items, archiveSummary: result.summary });
    }

    if (action === 'restoreIntakeEnquiry') {
      const intakeEnquiry = await restoreIntakeEnquiry(body.intakeId, auth.user);
      return json({ intakeEnquiry });
    }

    if (action === 'permanentlyDeleteIntakeEnquiry') {
      requireAdminAccess(accessContext, 'Permanent enquiry deletion');
      const result = await permanentlyDeleteIntakeEnquiry(body.intakeId, auth.user);
      return json({ deletedIntakeEnquiryId: body.intakeId, purgeSummary: result });
    }

    if (action === 'deleteIntakeEnquiry') {
      const result = await deleteIntakeEnquiry(body.intakeId);
      return json({ deletedIntakeEnquiryId: result.deleted ? body.intakeId : '', purgeSummary: result });
    }

    if (action === 'convertIntakeToClient') {
      const result = await convertIntakeToClient(body.intakeId);
      return json({ ...result });
    }


    if (action === 'saveInstructionSet') {
      const instructionSet = await saveInstructionSet(body.instructionSet || {}, auth.user);
      return json({ instructionSet });
    }

    if (action === 'deleteInstructionSet') {
      await deleteInstructionSet(body.instructionSetId);
      return json({ deletedInstructionSetId: body.instructionSetId });
    }

    if (action === 'studioBlockLibrary') {
      return json(await studioLibrary(db(), accessContext, body, auth.user?.email || auth.user?.name || 'CRM adviser'));
    }

    if (action === 'saveInstructionTemplateLibrary') {
      requireAdminAccess(accessContext, 'Instruction template management');
      const result = await saveInstructionTemplateLibrary(body.library || {}, body.versionEvent || null, auth.user);
      await writeCacheJson(CRM_REFERENCE_STORE, CRM_INSTRUCTION_LIBRARY_CACHE_KEY, result.library, { silent: true });
      return json({ instructionTemplateLibrary: result.library, instructionTemplateVersions: result.versions });
    }

    if (action === 'getAgreementSet') {
      const agreementSet = await readAgreementSetWithSignatories(body.agreementSetId);
      if (!agreementSet) throw new Error('Agreement not found.');
      // Keep this response deliberately small. Signed agreements can include a large
      // base64 signature image, and returning the entire CRM dataset made opening
      // Agreement Studio unnecessarily slow.
      return json({ agreementSet });
    }

    if (action === 'saveAgreementSet') {
      const agreementSet = await saveAgreementSet(body.agreementSet || {}, auth.user);
      return json({ agreementSet });
    }

    if (action === 'changeAgreementStatus') {
      const agreementSet = await changeAgreementStatus(body.change || {}, auth.user);
      return json({ agreementSet });
    }

    if (action === 'deleteAgreementSet') {
      await deleteAgreementSet(body.agreementSetId);
      return json({ deletedAgreementSetId: body.agreementSetId });
    }

    if (action === 'saveAgreementTemplateLibrary') {
      requireAdminAccess(accessContext, 'Agreement template management');
      const result = await saveAgreementTemplateLibrary(body.library || {}, body.versionEvent || null, auth.user);
      await writeCacheJson(CRM_REFERENCE_STORE, CRM_AGREEMENT_LIBRARY_CACHE_KEY, result.library, { silent: true });
      return json({ agreementTemplateLibrary: result.library, agreementTemplateVersions: result.versions });
    }

    if (action === 'issueAgreementSet') {
      const result = await issueAgreementSet(body.agreementSet || {}, body.issue || {}, auth.user);
      return json({ ...result });
    }

    if (action === 'saveClient') {
      const client = await saveClient(body.client, auth.user);
      return json({ client: await readSingleClient(client.id), emailLog: client.portalAccessEmailLog || null });
    }

    if (action === 'updatePortalMessageStatus') {
      await updatePortalMessageStatus(body.clientId, body.messageId, body.status);
      return json({ client: await readSingleClient(body.clientId) });
    }

    if (action === 'uploadPortalDocument') {
      await uploadPortalDocument(body.clientId, body.document || {}, auth.user);
      return json({ client: await readSingleClient(body.clientId) });
    }

    if (action === 'updatePortalDocument') {
      await updatePortalDocument(body.clientId, body.document || {});
      return json({ client: await readSingleClient(body.clientId) });
    }

    if (action === 'deletePortalDocument') {
      await deletePortalDocument(body.clientId, body.documentId);
      return json({ client: await readSingleClient(body.clientId) });
    }

    if (action === 'setClientStatus') {
      await setClientStatus(body.clientId, body.status);
      return json({ client: await readSingleClient(body.clientId) });
    }

    if (action === 'deleteClient') {
      await deleteClient(body.clientId);
      return json({ deletedClientId: body.clientId });
    }

    if (action === 'sendTestEmail') {
      const emailLog = await sendTestEmail(body.email || {}, auth.user);
      return json({ emailLog, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'saveEmailTemplate') {
      const emailTemplate = await saveEmailTemplate(body.template || {}, auth.user);
      await invalidateCrmReference(CRM_EMAIL_TEMPLATE_CACHE_KEY);
      return json({ emailTemplate });
    }

    if (action === 'resetEmailTemplate') {
      const emailTemplate = await resetEmailTemplate(body.templateKey || body.key || '', auth.user);
      await invalidateCrmReference(CRM_EMAIL_TEMPLATE_CACHE_KEY);
      return json({ emailTemplate });
    }

    if (action === 'sendIntakeOutcomeEmail') {
      const emailLog = await sendIntakeOutcomeEmail(body.intake || {}, body.outcome || 'approve', auth.user, body.approvalEmail);
      return json({ emailLog, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'sendIntakeCvRequestEmail') {
      const emailLog = await sendIntakeCvRequestEmail(body.intake || {}, auth.user);
      return json({ emailLog, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'sendIntakeResultsToAdviser') {
      const emailLog = await sendIntakeResultsToAdviser(body.intake || {}, body.summary || {}, auth.user);
      return json({ emailLog, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'sendIntakeDraftResumeEmail') {
      const result = await sendIntakeDraftResumeEmail(body.draftId, auth.user);
      return json({ intakeDraft: result.draft, emailLog: result.emailLog, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'sendIntakeDraftReminderEmail') {
      const result = await sendIntakeDraftReminderEmail(body.draftId, auth.user);
      return json({ intakeDraft: result.draft, emailLog: result.emailLog, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'deleteIntakeDraft') {
      requireAdminAccess(accessContext, 'Incomplete assessment deletion');
      await deleteIntakeDraft(body.draftId);
      return json({ deletedIntakeDraftId: body.draftId });
    }

    if (action === 'sendContactIntakeInviteEmail') {
      const emailLog = await sendContactIntakeInviteEmail(body.contact || {}, auth.user);
      return json({ emailLog, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'sendContactUnableToAssistEmail') {
      const emailLog = await sendContactUnableToAssistEmail(body.contact || {}, auth.user);
      return json({ emailLog, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'seminarBulk') {
      const handler=String(body.operation||'').startsWith('followup')?followupOperations:seminarOperations;
      let result;
      try { result = await handler(db(), body, auth.user?.email || auth.user?.name || accessContext.adviserName || 'CRM adviser'); }
      catch (error) {
        if (body.operation === 'archive') {
          console.error('Seminar close/archive failed', error);
          return json({error:'The seminar could not finish closing and archiving. Refresh the seminar list to check its current status, then try again. If this continues, contact your administrator.'},500);
        }
        throw error;
      }
      if (result.job?.id && (['followupQueue','followupRetry','retryFailed'].includes(body.operation) || body.operation === 'create' && body.mode === 'now')) result.dispatched = await dispatchReminders(result.job.id);
      return json({ ...result, ...(result.seminar ? {seminar: mapSeminarFromDb(result.seminar), seminarRegistrations: result.registrations.map(mapSeminarRegistrationFromDb)} : {}) });
    }

    if (action === 'saveSeminar') {
      const seminar = await saveSeminar(body.seminar || {});
      return json({ seminar });
    }

    if (action === 'deleteSeminar') {
      await deleteSeminar(body.seminarId);
      return json({ deletedSeminarId: body.seminarId });
    }

    if (action === 'saveSeminarRegistration') {
      const registration = await saveSeminarRegistration(body.registration || {}, auth.user);
      return json({ seminarRegistration: registration });
    }

    if (action === 'saveFeedbackSubmission') {
      const feedbackSubmission = await saveFeedbackSubmission(body.feedback || {}, auth.user);
      return json({ feedbackSubmission });
    }

    if (action === 'deleteFeedbackSubmission') {
      await deleteFeedbackSubmission(body.feedbackId);
      return json({ deletedFeedbackSubmissionId: body.feedbackId });
    }

    if (action === 'sendSeminarRegistrationEmail') {
      const emailLog = await sendSeminarRegistrationEmail(body.registrationId, body.outcome || 'approve', auth.user);
      const rows = await db().sql`SELECT id, seminar_id, status, full_name, date_of_birth, citizenship_country, residence_country, timezone, email, partnership_status, highest_qualification, current_occupation, work_history, health_character_issues, english_ability, raw_payload, reviewed_by, approved_at, declined_at, created_at, updated_at FROM seminar_registrations WHERE id = ${body.registrationId} LIMIT 1`;
      return json({ emailLog, seminarRegistration: rows[0] ? mapSeminarRegistrationFromDb(rows[0]) : null, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'saveConsultationType') {
      const consultationType = await saveConsultationType(body.consultationType || body.type || {});
      await invalidateCrmReference(CRM_CONSULTATION_TYPE_CACHE_KEY);
      return json({ consultationType });
    }

    if (action === 'deleteConsultationType') {
      const deletedConsultationTypeId = body.consultationTypeId || body.typeId;
      await deleteConsultationType(deletedConsultationTypeId);
      await invalidateCrmReference(CRM_CONSULTATION_TYPE_CACHE_KEY);
      const rows = await db().sql`SELECT id, name, duration_minutes, price_nzd, paid, description, active, sort_order, buffer_minutes, created_at, updated_at FROM consultation_types ORDER BY sort_order ASC, name ASC`;
      const consultationTypes = rows.map(mapConsultationTypeFromDb);
      await writeCacheJson(CRM_REFERENCE_STORE, CRM_CONSULTATION_TYPE_CACHE_KEY, consultationTypes, { silent: true });
      return json({ consultationTypes, deletedConsultationTypeId });
    }

    if (action === 'saveBookingAvailability') {
      const bookingAvailabilityItem = await saveBookingAvailability(body.availability || {});
      return json({ bookingAvailabilityItem });
    }

    if (action === 'saveBookingAvailabilityBulk') {
      await saveBookingAvailabilityBulk(body.availability || {});
      const rows = await db().sql`SELECT id, adviser_id, day_of_week, start_time, end_time, consultation_type_ids, active, created_at, updated_at FROM adviser_booking_availability ORDER BY adviser_id ASC, day_of_week ASC, start_time ASC`;
      return json({ bookingAvailability: rows.map(mapBookingAvailabilityFromDb) });
    }

    if (action === 'deleteBookingAvailability') {
      await deleteBookingAvailability(body.availabilityId);
      return json({ deletedBookingAvailabilityId: body.availabilityId });
    }

    if (action === 'saveBookingBlock') {
      const bookingBlock = await saveBookingBlock(body.block || {});
      return json({ bookingBlock });
    }

    if (action === 'saveBookingBlockBulk') {
      await saveBookingBlockBulk(body.block || {});
      const rows = await db().sql`SELECT id, adviser_id, block_date, start_time, end_time, all_day, reason, created_at, updated_at FROM adviser_booking_blocks ORDER BY block_date DESC, start_time ASC`;
      return json({ bookingBlocks: rows.map(mapBookingBlockFromDb) });
    }

    if (action === 'deleteBookingBlock') {
      await deleteBookingBlock(body.blockId);
      return json({ deletedBookingBlockId: body.blockId });
    }

    if (action === 'saveBookingLink') {
      const bookingLink = await saveBookingLink(body.link || {});
      return json({ bookingLink });
    }

    if (action === 'deleteBookingLink') {
      await deleteBookingLink(body.linkId);
      return json({ deletedBookingLinkId: body.linkId });
    }

    if (action === 'saveConsultationBooking') {
      const consultationBooking = await saveConsultationBooking(body.booking || {});
      return json({ consultationBooking });
    }

    if (action === 'cancelConsultationBooking') {
      const result = await cancelConsultationBooking(body.bookingId || body.id, auth.user);
      return json({ ...result, emailConfig: getEmailConfigStatus() });
    }

    if (action === 'saveCommercialClient') {
      const commercialClient = await saveCommercialClient(body.commercialClient || body.client || {}, auth.user);
      return json({ commercialClient });
    }

    if (action === 'deleteCommercialClient') {
      requireAdminAccess(accessContext, 'Delete commercial client');
      const deletedCommercialClientId = body.commercialClientId || body.clientId;
      await deleteCommercialClient(deletedCommercialClientId);
      return json({ deletedCommercialClientId });
    }

    if (action === 'saveCommercialPortalUser') {
      const commercialClient = await saveCommercialPortalUser(body.commercialClientId, body.portalUser || body.user || {}, auth.user);
      return json({ commercialClient });
    }

    if (action === 'deleteCommercialPortalUser') {
      const commercialClient = await deleteCommercialPortalUser(body.commercialClientId, body.portalUserId || body.userId, auth.user);
      return json({ commercialClient });
    }

    if (action === 'saveCommercialWorker') {
      const commercialClient = await saveCommercialWorker(body.commercialClientId, body.worker || {}, auth.user, 'CRM adviser');
      return json({ commercialClient });
    }

    if (action === 'importCommercialWorkers') {
      const result = await importCommercialWorkers(body.commercialClientId, body.workers || [], auth.user, 'CRM adviser');
      return json({ ...result });
    }

    if (action === 'archiveCommercialWorker') {
      const commercialClient = await archiveCommercialWorker(body.commercialClientId, body.workerId, auth.user, 'CRM adviser');
      return json({ commercialClient });
    }

    if (action === 'saveCommercialJobCheck') {
      const commercialClient = await saveCommercialJobCheck(body.commercialClientId, body.jobCheck || {}, auth.user, 'CRM adviser');
      return json({ commercialClient });
    }

    if (action === 'archiveCommercialJobCheck') {
      const commercialClient = await archiveCommercialJobCheck(body.commercialClientId, body.jobCheckId, auth.user, 'CRM adviser');
      return json({ commercialClient });
    }

    if (action === 'saveCommercialComplianceItem') {
      const commercialClient = await saveCommercialComplianceItem(body.commercialClientId, body.item || {}, auth.user, 'CRM adviser');
      return json({ commercialClient });
    }

    if (action === 'archiveCommercialComplianceItem') {
      const commercialClient = await archiveCommercialComplianceItem(body.commercialClientId, body.itemId, auth.user, 'CRM adviser');
      return json({ commercialClient });
    }

    if (action === 'saveCommercialDocument') {
      const commercialClient = await saveCommercialDocument(body.commercialClientId, body.document || {}, auth.user, 'CRM adviser');
      return json({ commercialClient });
    }

    if (action === 'deleteCommercialDocument') {
      const commercialClient = await deleteCommercialDocument(body.commercialClientId, body.documentId, auth.user, 'CRM adviser');
      return json({ commercialClient });
    }

    if (action === 'downloadIntakeUpload') {
      const upload = await downloadIntakeUpload(body.intakeId, body.kind);
      return json({ upload });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (error) {
    console.error(error);
    const status = Number(error?.statusCode || 500);
    return json({ error: status === 403 ? String(error?.message || 'Administrator access required.') : 'CRM function error', detail: String(error?.message || error) }, status);
  }
}

async function checkAuth(event) {
  const expected = process.env.CRM_ACCESS_TOKEN;
  const headers = event.headers || {};
  const provided = headers['x-crm-token'] || headers['X-CRM-Token'] || extractBearer(headers.authorization || headers.Authorization);

  if (expected && provided === expected) return { ok: true, mode: 'token-fallback' };

  const contextUser = event.context?.clientContext?.user || event.context?.user || null;
  if (contextUser?.email) return { ok: true, mode: 'identity-context', user: contextUser };

  try {
    const user = await getUser();
    if (user?.email) return { ok: true, mode: 'identity', user };
  } catch (error) {
    console.warn('Identity check failed', error?.message || error);
  }

  return { ok: false, mode: expected ? 'none' : 'identity-required' };
}

async function resolveCrmAccess(auth = {}) {
  if (!auth?.ok) return { role: 'User', adviserId: '', source: 'unauthorised' };
  if (auth.mode === 'token-fallback') return { role: 'Admin', adviserId: '', source: 'access-token' };

  const identityRoles = new Set([
    ...(Array.isArray(auth.user?.roles) ? auth.user.roles : []),
    ...(Array.isArray(auth.user?.app_metadata?.roles) ? auth.user.app_metadata.roles : []),
    ...(Array.isArray(auth.user?.appMetadata?.roles) ? auth.user.appMetadata.roles : []),
    auth.user?.role,
  ].filter(Boolean).map((role) => String(role).trim().toLowerCase()));
  const identityAdmin = identityRoles.has('admin') || identityRoles.has('manager');

  const email = normaliseEmailAddress(auth.user?.email);
  if (!email) return { role: identityAdmin ? 'Admin' : 'User', adviserId: '', source: identityAdmin ? 'identity-role' : 'identity-default' };

  const database = db();
  const rows = await database.sql`
    SELECT id, access_role
    FROM advisers
    WHERE LOWER(COALESCE(login_email, '')) = ${email}
       OR LOWER(COALESCE(email, '')) = ${email}
    ORDER BY CASE WHEN LOWER(COALESCE(login_email, '')) = ${email} THEN 0 ELSE 1 END
    LIMIT 1
  `;
  const adviser = rows[0] || null;
  const adminCountRows = await database.sql`SELECT COUNT(*)::int AS count FROM advisers WHERE access_role = 'Admin' AND active = TRUE`;
  const hasAssignedAdmin = Number(adminCountRows[0]?.count || 0) > 0;

  if (!adviser) {
    return { role: identityAdmin ? 'Admin' : 'User', adviserId: '', source: identityAdmin ? 'identity-role' : 'identity-default' };
  }

  const role = hasAssignedAdmin ? normaliseCrmAccessRole(adviser.access_role) : 'Admin';
  return {
    role,
    adviserId: adviser.id || '',
    source: hasAssignedAdmin ? 'adviser-profile' : 'bootstrap-first-admin',
  };
}

function requireAdminAccess(accessContext = {}, feature = 'This action') {
  if (normaliseCrmAccessRole(accessContext.role) === 'Admin') return;
  const error = new Error(`${feature} is restricted to CRM administrators.`);
  error.statusCode = 403;
  throw error;
}

function normaliseCrmAccessRole(value) {
  return String(value || '').trim().toLowerCase() === 'admin' ? 'Admin' : 'User';
}

function normaliseEmailAddress(value) {
  return String(value || '').trim().toLowerCase();
}

function serialiseIdentityUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email || '',
    name: user.name || '',
    role: user.role || '',
    roles: Array.isArray(user.roles) ? user.roles : [],
  };
}

function extractBearer(value) {
  if (!value) return '';
  const match = String(value).match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : value;
}

function db() {
  const connectionString = process.env.NETLIFY_DB_URL || process.env.NETLIFY_DATABASE_URL || process.env.DATABASE_URL;
  if (connectionString) {
    return getDatabase({ connectionString });
  }
  return getDatabase();
}


async function ensureSchema() {
  const database = db();
  await database.sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS advisers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      role TEXT,
      email TEXT,
      login_email TEXT,
      profile_photo_url TEXT,
      availability_status TEXT NOT NULL DEFAULT 'Available',
      phone TEXT,
      licence TEXT,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`ALTER TABLE advisers ADD COLUMN IF NOT EXISTS access_role TEXT NOT NULL DEFAULT 'User'`;
  await database.sql`UPDATE advisers SET access_role = 'User' WHERE access_role IS NULL OR access_role NOT IN ('Admin', 'User')`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS clients (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      first_name TEXT,
      last_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      nationality TEXT,
      date_of_birth DATE,
      location TEXT,
      sharepoint_folder_url TEXT,
      one_law_client_number TEXT,
      matter_name TEXT,
      case_strategy TEXT,
      case_type TEXT NOT NULL,
      primary_adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
      backup_adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
      priority TEXT NOT NULL DEFAULT 'Normal',
      client_status TEXT NOT NULL DEFAULT 'Active',
      next_action TEXT,
      next_action_due DATE,
      next_action_log JSONB NOT NULL DEFAULT '[]'::jsonb,
      matter_status TEXT NOT NULL DEFAULT 'No current action',
      matter_review_date DATE,
      matter_activity JSONB NOT NULL DEFAULT '[]'::jsonb,
      portal_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      portal_email TEXT,
      portal_status_update TEXT,
      portal_next_step TEXT,
      portal_visible_document_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      portal_visible_deadline_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      portal_visible_appointment_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      portal_visible_billing_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      portal_resource_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
      portal_access_code_hash TEXT,
      portal_last_published_at TIMESTAMPTZ,
      portal_last_accessed_at TIMESTAMPTZ,
      notes TEXT,
      family_members JSONB NOT NULL DEFAULT '[]'::jsonb,
      document_checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`
    CREATE TABLE IF NOT EXISTS client_stages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      stage_key TEXT NOT NULL,
      stage_label TEXT NOT NULL,
      mandatory BOOLEAN NOT NULL DEFAULT FALSE,
      applied BOOLEAN NOT NULL DEFAULT TRUE,
      completed BOOLEAN NOT NULL DEFAULT FALSE,
      completed_date DATE,
      sort_order INTEGER NOT NULL,
      UNIQUE (client_id, stage_key)
    )
  `;
  await database.sql`
    CREATE TABLE IF NOT EXISTS client_deadlines (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      deadline_type TEXT NOT NULL,
      deadline_date DATE,
      note TEXT,
      action_status TEXT NOT NULL DEFAULT 'watching',
      review_date DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`
    CREATE TABLE IF NOT EXISTS billing_milestones (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      milestone TEXT NOT NULL,
      due_date DATE,
      amount NUMERIC(12,2) NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'WIP',
      invoice_no TEXT,
      billing_trigger_type TEXT NOT NULL DEFAULT 'Date',
      billing_stage_key TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`
    CREATE TABLE IF NOT EXISTS personal_tasks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
      client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      due_date DATE,
      status TEXT NOT NULL DEFAULT 'Open',
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`
    CREATE TABLE IF NOT EXISTS calendar_entries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
      adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      appointment_type TEXT NOT NULL DEFAULT 'Client meeting',
      appointment_date DATE NOT NULL,
      start_time TEXT,
      end_time TEXT,
      location TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'Open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`ALTER TABLE advisers ADD COLUMN IF NOT EXISTS login_email TEXT`;
  await database.sql`ALTER TABLE advisers ADD COLUMN IF NOT EXISTS profile_photo_url TEXT`;
  await database.sql`ALTER TABLE advisers ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'Available'`;
  await database.sql`ALTER TABLE advisers ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}'::jsonb`;
  await database.sql`UPDATE advisers SET availability_status = 'Available' WHERE availability_status IS NULL OR availability_status = ''`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS case_strategy TEXT`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS date_of_birth DATE`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS family_members JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS document_checklist JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS sharepoint_folder_url TEXT`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS one_law_client_number TEXT`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS next_action_log JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS matter_status TEXT NOT NULL DEFAULT 'No current action'`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS matter_review_date DATE`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS matter_activity JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_enabled BOOLEAN NOT NULL DEFAULT FALSE`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_email TEXT`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_status_update TEXT`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_next_step TEXT`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_visible_document_ids JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_visible_deadline_ids JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_visible_appointment_ids JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_visible_billing_ids JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_resource_settings JSONB NOT NULL DEFAULT '{}'::jsonb`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_access_code_hash TEXT`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_last_published_at TIMESTAMPTZ`;
  await database.sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS portal_last_accessed_at TIMESTAMPTZ`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_clients_portal_email ON clients (LOWER(portal_email))`;
  await database.sql`CREATE TABLE IF NOT EXISTS client_portal_access_log (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id UUID REFERENCES clients(id) ON DELETE CASCADE,
      portal_email TEXT,
      action TEXT NOT NULL DEFAULT 'login',
      ip_address TEXT,
      user_agent TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`ALTER TABLE calendar_entries ADD COLUMN IF NOT EXISTS appointment_type TEXT NOT NULL DEFAULT 'Client meeting'`;
  await database.sql`ALTER TABLE billing_milestones ADD COLUMN IF NOT EXISTS billing_trigger_type TEXT NOT NULL DEFAULT 'Date'`;
  await database.sql`ALTER TABLE billing_milestones ADD COLUMN IF NOT EXISTS billing_stage_key TEXT`;
  await database.sql`ALTER TABLE client_deadlines ADD COLUMN IF NOT EXISTS action_status TEXT`;
  await database.sql`ALTER TABLE client_deadlines ADD COLUMN IF NOT EXISTS review_date DATE`;
  await database.sql`UPDATE client_deadlines SET action_status = CASE WHEN LOWER(deadline_type) LIKE '%ppi%' OR LOWER(deadline_type) LIKE '%filing%' THEN 'active' ELSE 'watching' END WHERE action_status IS NULL OR action_status = ''`;
  await database.sql`ALTER TABLE client_deadlines ALTER COLUMN action_status SET DEFAULT 'watching'`;
  await database.sql`ALTER TABLE client_deadlines ALTER COLUMN action_status SET NOT NULL`;
  await database.sql`UPDATE billing_milestones SET status = 'WIP' WHERE status IN ('Draft', 'Scheduled')`;
  await database.sql`UPDATE billing_milestones SET status = 'Invoiced' WHERE status = 'Paid'`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_advisers_login_email ON advisers (LOWER(login_email))`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_clients_case_type ON clients(case_type)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_clients_one_law_client_number ON clients(one_law_client_number)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_clients_primary_adviser ON clients(primary_adviser_id)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_client_deadlines_date ON client_deadlines(deadline_date)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_client_deadlines_action_status ON client_deadlines(action_status)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_client_deadlines_review_date ON client_deadlines(review_date)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_billing_milestones_due_date ON billing_milestones(due_date)`;
  // v0.18.09: additive, idempotent columns; all pre-existing personal reminders remain unchanged.
  await database.sql`ALTER TABLE personal_tasks ADD COLUMN IF NOT EXISTS delegated BOOLEAN NOT NULL DEFAULT FALSE`;
  await database.sql`ALTER TABLE personal_tasks ADD COLUMN IF NOT EXISTS assigned_by_id UUID REFERENCES advisers(id) ON DELETE SET NULL`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_personal_tasks_assigned_by ON personal_tasks(assigned_by_id)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_personal_tasks_due_date ON personal_tasks(due_date)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_personal_tasks_adviser ON personal_tasks(adviser_id)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_calendar_entries_date ON calendar_entries(appointment_date)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_calendar_entries_client ON calendar_entries(client_id)`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS library_entries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      entry_type TEXT NOT NULL DEFAULT 'Policy',
      reference_code TEXT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      status TEXT NOT NULL DEFAULT 'Current',
      official_url TEXT,
      version_label TEXT,
      acceptable_until DATE,
      related_case_types JSONB NOT NULL DEFAULT '[]'::jsonb,
      related_document_items JSONB NOT NULL DEFAULT '[]'::jsonb,
      internal_summary TEXT,
      adviser_notes TEXT,
      last_reviewed DATE,
      next_review_due DATE,
      reviewed_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_calendar_entries_adviser ON calendar_entries(adviser_id)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_library_entries_type ON library_entries(entry_type)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_library_entries_status ON library_entries(status)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_library_entries_review_due ON library_entries(next_review_due)`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS client_portal_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      portal_email TEXT,
      message_type TEXT NOT NULL DEFAULT 'client_note',
      title TEXT,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'New',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_client_portal_messages_client ON client_portal_messages(client_id, created_at DESC)`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS client_portal_documents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'THiS instructions',
      description TEXT,
      file_name TEXT NOT NULL,
      file_type TEXT NOT NULL DEFAULT 'application/pdf',
      file_size INTEGER NOT NULL DEFAULT 0,
      blob_key TEXT NOT NULL,
      visible_to_client BOOLEAN NOT NULL DEFAULT TRUE,
      uploaded_by TEXT,
      uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`ALTER TABLE client_portal_documents ADD COLUMN IF NOT EXISTS visible_to_client BOOLEAN DEFAULT TRUE`;
  await database.sql`ALTER TABLE client_portal_documents ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
  await database.sql`UPDATE client_portal_documents SET visible_to_client = TRUE WHERE visible_to_client IS NULL`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_client_portal_documents_client ON client_portal_documents(client_id, uploaded_at DESC)`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS intake_enquiries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      status TEXT NOT NULL DEFAULT 'New',
      assigned_adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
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
      converted_client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`ALTER TABLE intake_enquiries ADD COLUMN IF NOT EXISTS assigned_adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL`;
  await database.sql`ALTER TABLE intake_enquiries ADD COLUMN IF NOT EXISTS converted_client_id UUID REFERENCES clients(id) ON DELETE SET NULL`;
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
  await database.sql`
    CREATE TABLE IF NOT EXISTS seminars (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title TEXT,
      seminar_date DATE,
      seminar_time TEXT,
      timezone TEXT NOT NULL DEFAULT 'Pacific/Auckland',
      presenter_name TEXT,
      zoom_link TEXT,
      zoom_password TEXT,
      status TEXT NOT NULL DEFAULT 'Active',
      registration_open BOOLEAN NOT NULL DEFAULT TRUE,
      internal_notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_seminars_status_date ON seminars(status, seminar_date DESC)`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS seminar_registrations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      seminar_id UUID NOT NULL REFERENCES seminars(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'New',
      full_name TEXT,
      date_of_birth DATE,
      citizenship_country TEXT,
      residence_country TEXT,
      timezone TEXT,
      email TEXT,
      partnership_status TEXT,
      highest_qualification TEXT,
      current_occupation TEXT,
      work_history TEXT,
      health_character_issues TEXT,
      english_ability TEXT,
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      reviewed_by TEXT,
      approved_at TIMESTAMPTZ,
      declined_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_seminar_registrations_seminar ON seminar_registrations(seminar_id, created_at DESC)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_seminar_registrations_status ON seminar_registrations(status)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_seminar_registrations_email ON seminar_registrations(LOWER(email))`;

  await database.sql`
    CREATE TABLE IF NOT EXISTS feedback_submissions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      status TEXT NOT NULL DEFAULT 'New',
      first_name TEXT,
      last_name TEXT,
      email TEXT,
      phone TEXT,
      adviser_name TEXT,
      application_type TEXT,
      overall_rating TEXT,
      recommendation_rating TEXT,
      service_strengths TEXT,
      improvement_suggestions TEXT,
      permission_to_contact TEXT,
      permission_to_use_feedback TEXT,
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      reviewed_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_feedback_submissions_status ON feedback_submissions(status)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_feedback_submissions_created_at ON feedback_submissions(created_at DESC)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_feedback_submissions_email ON feedback_submissions(LOWER(email))`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS email_notifications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      related_record_type TEXT NOT NULL DEFAULT 'test',
      related_record_id UUID,
      client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
      intake_id UUID REFERENCES intake_enquiries(id) ON DELETE SET NULL,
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
  await database.sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_email_notifications_intake_draft_reminder_once ON email_notifications(related_record_id, template_key) WHERE related_record_type = 'intake_draft' AND template_key = 'assessment_incomplete_reminder' AND status IN ('Sending', 'Sent')`;

  await database.sql`
    CREATE TABLE IF NOT EXISTS instruction_sets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      pack_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draft',
      standalone_label TEXT,
      studio_state JSONB NOT NULL DEFAULT '{}'::jsonb,
      template_version JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_by TEXT,
      updated_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      issued_at TIMESTAMPTZ
    )`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_instruction_sets_client_id ON instruction_sets(client_id)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_instruction_sets_updated_at ON instruction_sets(updated_at DESC)`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS instruction_template_library (
      id TEXT PRIMARY KEY DEFAULT 'master',
      library_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS instruction_template_versions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      pack_id TEXT NOT NULL,
      version_label TEXT NOT NULL,
      change_note TEXT,
      snapshot JSONB NOT NULL,
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_instruction_template_versions_pack ON instruction_template_versions(pack_id, created_at DESC)`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS agreement_sets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
      adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      app_type TEXT NOT NULL DEFAULT 'other',
      status TEXT NOT NULL DEFAULT 'Draft',
      standalone_label TEXT,
      recipient_email TEXT,
      studio_state JSONB NOT NULL DEFAULT '{}'::jsonb,
      template_version JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_by TEXT,
      updated_by TEXT,
      issued_at TIMESTAMPTZ,
      accepted_at TIMESTAMPTZ,
      accepted_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`ALTER TABLE agreement_sets ADD COLUMN IF NOT EXISTS intake_id UUID REFERENCES intake_enquiries(id) ON DELETE SET NULL`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_agreement_sets_client_id ON agreement_sets(client_id)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_agreement_sets_intake_id ON agreement_sets(intake_id)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_agreement_sets_updated_at ON agreement_sets(updated_at DESC)`;
  await database.sql`ALTER TABLE agreement_sets ADD COLUMN IF NOT EXISTS manual_status JSONB`;
  await database.sql`CREATE TABLE IF NOT EXISTS agreement_status_audit (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), agreement_id UUID NOT NULL REFERENCES agreement_sets(id) ON DELETE RESTRICT, previous_status TEXT NOT NULL, next_status TEXT NOT NULL, detail JSONB NOT NULL DEFAULT '{}'::jsonb, changed_by TEXT NOT NULL, changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_agreement_status_audit_agreement ON agreement_status_audit(agreement_id, changed_at DESC)`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS agreement_template_library (
      id TEXT PRIMARY KEY DEFAULT 'master',
      library_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS agreement_template_versions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      version_label TEXT NOT NULL,
      change_note TEXT,
      snapshot JSONB NOT NULL,
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS agreement_signatories (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      agreement_id UUID NOT NULL REFERENCES agreement_sets(id) ON DELETE CASCADE,
      name TEXT,
      email TEXT NOT NULL,
      role TEXT,
      required BOOLEAN NOT NULL DEFAULT TRUE,
      token_hash TEXT NOT NULL UNIQUE,
      token_last_four TEXT,
      status TEXT NOT NULL DEFAULT 'Sent',
      expires_at TIMESTAMPTZ,
      viewed_at TIMESTAMPTZ,
      accepted_at TIMESTAMPTZ,
      typed_name TEXT,
      signature_data TEXT,
      declarations JSONB NOT NULL DEFAULT '{}'::jsonb,
      ip_address TEXT,
      user_agent TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_agreement_signatories_agreement ON agreement_signatories(agreement_id, created_at)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_agreement_signatories_token_hash ON agreement_signatories(token_hash)`;
  await ensureCommercialSchema(database);
  await ensureConsultationBookingSchema(database);
  await ensureEmailTemplateSchema(database);
  await ensureFollowupSchema(database);
}


async function ensureCommercialSchema(database = db()) {
  await database.sql`
    CREATE TABLE IF NOT EXISTS commercial_clients (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legal_name TEXT NOT NULL,
      trading_name TEXT,
      nzbn TEXT,
      company_number TEXT,
      gst_number TEXT,
      ird_number TEXT,
      industry TEXT,
      business_description TEXT,
      address TEXT,
      primary_contact_name TEXT,
      primary_contact_email TEXT,
      primary_contact_phone TEXT,
      primary_adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
      backup_adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
      client_status TEXT NOT NULL DEFAULT 'Active',
      sharepoint_folder_url TEXT,
      one_law_client_number TEXT,
      accreditation_type TEXT,
      accreditation_status TEXT NOT NULL DEFAULT 'Not recorded',
      accreditation_approval_date DATE,
      accreditation_expiry_date DATE,
      accreditation_renewal_date DATE,
      accreditation_notes TEXT,
      compliance_summary TEXT,
      internal_notes TEXT,
      portal_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      reminder_notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      portal_last_accessed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS commercial_portal_users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      commercial_client_id UUID NOT NULL REFERENCES commercial_clients(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Company User',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      access_code_hash TEXT,
      last_accessed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (commercial_client_id, email)
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS commercial_workers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      commercial_client_id UUID NOT NULL REFERENCES commercial_clients(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      job_title TEXT,
      work_location TEXT,
      visa_type TEXT,
      visa_start_date DATE,
      visa_expiry_date DATE,
      passport_expiry_date DATE,
      employment_start_date DATE,
      employment_end_date DATE,
      hours_per_week NUMERIC(6,2),
      pay_rate NUMERIC(12,2),
      job_check_reference TEXT,
      job_check_id UUID,
      visa_conditions TEXT,
      responsible_manager TEXT,
      status TEXT NOT NULL DEFAULT 'Active',
      adviser_review_status TEXT NOT NULL DEFAULT 'Needs review',
      employer_notes TEXT,
      internal_notes TEXT,
      created_by TEXT,
      updated_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS commercial_job_checks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      commercial_client_id UUID NOT NULL REFERENCES commercial_clients(id) ON DELETE CASCADE,
      reference_number TEXT NOT NULL,
      role_title TEXT NOT NULL,
      skill_level TEXT,
      work_location TEXT,
      pay_rate_min NUMERIC(12,2),
      pay_rate_max NUMERIC(12,2),
      pay_frequency TEXT NOT NULL DEFAULT 'Hourly',
      positions_approved INTEGER NOT NULL DEFAULT 1,
      positions_used INTEGER NOT NULL DEFAULT 0,
      issue_date DATE NOT NULL,
      expiry_date DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active',
      employer_notes TEXT,
      internal_notes TEXT,
      adviser_review_status TEXT NOT NULL DEFAULT 'Needs review',
      created_by TEXT,
      updated_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS commercial_compliance_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      commercial_client_id UUID NOT NULL REFERENCES commercial_clients(id) ON DELETE CASCADE,
      worker_id UUID REFERENCES commercial_workers(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General compliance',
      status TEXT NOT NULL DEFAULT 'Open',
      due_date DATE,
      completed_date DATE,
      employer_notes TEXT,
      internal_notes TEXT,
      adviser_review_status TEXT NOT NULL DEFAULT 'Needs review',
      created_by TEXT,
      updated_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS commercial_documents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      commercial_client_id UUID NOT NULL REFERENCES commercial_clients(id) ON DELETE CASCADE,
      worker_id UUID REFERENCES commercial_workers(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Compliance',
      document_url TEXT,
      blob_key TEXT,
      file_name TEXT,
      mime_type TEXT,
      size_bytes BIGINT,
      uploaded_by_type TEXT,
      expiry_date DATE,
      notes TEXT,
      visible_to_employer BOOLEAN NOT NULL DEFAULT TRUE,
      created_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS commercial_audit_log (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      commercial_client_id UUID NOT NULL REFERENCES commercial_clients(id) ON DELETE CASCADE,
      record_type TEXT NOT NULL,
      record_id UUID,
      action TEXT NOT NULL,
      changed_by TEXT,
      changed_by_type TEXT NOT NULL DEFAULT 'CRM adviser',
      summary TEXT,
      changes JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`ALTER TABLE commercial_clients ADD COLUMN IF NOT EXISTS reminder_notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE`;
  await database.sql`ALTER TABLE commercial_clients ADD COLUMN IF NOT EXISTS gst_number TEXT`;
  await database.sql`ALTER TABLE commercial_clients ADD COLUMN IF NOT EXISTS ird_number TEXT`;
  await database.sql`CREATE TABLE IF NOT EXISTS employer_accreditation_questionnaires (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), commercial_client_id UUID REFERENCES commercial_clients(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'Submitted', contact_first_name TEXT, contact_last_name TEXT, contact_email TEXT NOT NULL, contact_phone TEXT,
    legal_name TEXT NOT NULL, trading_name TEXT, nzbn TEXT, company_number TEXT, gst_number TEXT, ird_number TEXT,
    accreditation_application_type TEXT, accreditation_type TEXT, current_accreditation_expiry DATE, business_operation_length TEXT, viability_basis TEXT,
    key_people JSONB NOT NULL DEFAULT '[]'::jsonb, declarations JSONB NOT NULL DEFAULT '{}'::jsonb, uploaded_files JSONB NOT NULL DEFAULT '[]'::jsonb,
    duplicate_flags JSONB NOT NULL DEFAULT '{}'::jsonb, raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb, submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await database.sql`ALTER TABLE employer_accreditation_questionnaires ADD COLUMN IF NOT EXISTS review JSONB NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN IF NOT EXISTS review_revision INTEGER NOT NULL DEFAULT 0`;
  await database.sql`CREATE TABLE IF NOT EXISTS employer_accreditation_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resume_token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'Draft',
  contact_first_name TEXT,
  contact_last_name TEXT,
  contact_email TEXT NOT NULL,
  legal_name TEXT,
  nzbn TEXT,
  current_step INTEGER NOT NULL DEFAULT 1,
  progress_percent INTEGER NOT NULL DEFAULT 0,
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  uploaded_files JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  resume_email_sent_at TIMESTAMPTZ,
  submitted_questionnaire_id UUID REFERENCES employer_accreditation_questionnaires(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_employer_accreditation_questionnaires_client ON employer_accreditation_questionnaires(commercial_client_id, submitted_at DESC)`;
  await database.sql`ALTER TABLE commercial_workers ADD COLUMN IF NOT EXISTS job_check_id UUID`;
  await database.sql`ALTER TABLE commercial_documents ADD COLUMN IF NOT EXISTS blob_key TEXT`;
  await database.sql`ALTER TABLE commercial_documents ADD COLUMN IF NOT EXISTS file_name TEXT`;
  await database.sql`ALTER TABLE commercial_documents ADD COLUMN IF NOT EXISTS mime_type TEXT`;
  await database.sql`ALTER TABLE commercial_documents ADD COLUMN IF NOT EXISTS size_bytes BIGINT`;
  await database.sql`ALTER TABLE commercial_documents ADD COLUMN IF NOT EXISTS uploaded_by_type TEXT`;
  await database.sql`DO $$ BEGIN
    ALTER TABLE commercial_workers ADD CONSTRAINT commercial_workers_job_check_id_fkey FOREIGN KEY (job_check_id) REFERENCES commercial_job_checks(id) ON DELETE SET NULL;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$`;
  await database.sql`CREATE TABLE IF NOT EXISTS commercial_reminder_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), commercial_client_id UUID NOT NULL REFERENCES commercial_clients(id) ON DELETE CASCADE,
    record_type TEXT NOT NULL, record_id UUID, threshold_days INTEGER NOT NULL, expiry_date DATE NOT NULL, recipient_email TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending', provider_request_id TEXT, error_message TEXT, sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (commercial_client_id, record_type, record_id, threshold_days, expiry_date, recipient_email))`;
  await database.sql`UPDATE commercial_workers w SET job_check_id=j.id FROM commercial_job_checks j
    WHERE w.job_check_id IS NULL AND w.commercial_client_id=j.commercial_client_id
      AND LOWER(BTRIM(COALESCE(w.job_check_reference,'')))=LOWER(BTRIM(j.reference_number)) AND BTRIM(COALESCE(w.job_check_reference,''))<>''`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_clients_adviser ON commercial_clients(primary_adviser_id)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_clients_accreditation_expiry ON commercial_clients(accreditation_expiry_date)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_portal_users_email ON commercial_portal_users(LOWER(email))`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_workers_company ON commercial_workers(commercial_client_id, status)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_workers_visa_expiry ON commercial_workers(visa_expiry_date)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_workers_job_check ON commercial_workers(commercial_client_id, job_check_id, status)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_job_checks_company ON commercial_job_checks(commercial_client_id, status, expiry_date)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_job_checks_reference ON commercial_job_checks(commercial_client_id, reference_number)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_compliance_company ON commercial_compliance_items(commercial_client_id, status, due_date)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_documents_company ON commercial_documents(commercial_client_id, created_at DESC)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_documents_blob_key ON commercial_documents(blob_key) WHERE blob_key IS NOT NULL`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_reminder_due ON commercial_reminder_log(commercial_client_id, expiry_date, threshold_days, status)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_commercial_audit_company ON commercial_audit_log(commercial_client_id, created_at DESC)`;
}

function commercialActor(authUser = null) {
  return cleanCommercialText(authUser?.email || authUser?.name || 'CRM adviser', 300);
}

function cleanCommercialText(value, max = 12000) {
  return String(value ?? '').trim().slice(0, max);
}

function normaliseCommercialUrl(value) {
  const text = cleanCommercialText(value, 3000);
  if (!text) return '';
  try {
    const parsed = new URL(text);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function nullableCommercialNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normaliseCommercialStatus(value, allowed, fallback) {
  const text = cleanCommercialText(value, 100);
  return allowed.includes(text) ? text : fallback;
}

async function recordCommercialAudit(commercialClientId, recordType, recordId, action, changedBy, changedByType, summary, changes = {}) {
  if (!isUuid(commercialClientId)) return;
  await db().sql`
    INSERT INTO commercial_audit_log (commercial_client_id, record_type, record_id, action, changed_by, changed_by_type, summary, changes)
    VALUES (${commercialClientId}, ${cleanCommercialText(recordType, 80)}, ${nullableUuid(recordId)}, ${cleanCommercialText(action, 80)}, ${cleanCommercialText(changedBy, 300)}, ${cleanCommercialText(changedByType, 80) || 'CRM adviser'}, ${cleanCommercialText(summary, 1000)}, ${JSON.stringify(changes || {})}::jsonb)
  `;
}

function mapCommercialPortalUser(row = {}) {
  return {
    id: row.id || '',
    commercialClientId: row.commercial_client_id || '',
    name: row.name || '',
    email: row.email || '',
    role: row.role || 'Company User',
    active: row.active !== false,
    accessCodeSet: Boolean(row.access_code_hash),
    lastAccessedAt: row.last_accessed_at || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapCommercialWorker(row = {}) {
  return {
    id: row.id || '',
    commercialClientId: row.commercial_client_id || '',
    fullName: row.full_name || '',
    email: row.email || '',
    phone: row.phone || '',
    jobTitle: row.job_title || '',
    workLocation: row.work_location || '',
    visaType: row.visa_type || '',
    visaStartDate: toDateOnly(row.visa_start_date),
    visaExpiryDate: toDateOnly(row.visa_expiry_date),
    passportExpiryDate: toDateOnly(row.passport_expiry_date),
    employmentStartDate: toDateOnly(row.employment_start_date),
    employmentEndDate: toDateOnly(row.employment_end_date),
    hoursPerWeek: row.hours_per_week === null || row.hours_per_week === undefined ? '' : Number(row.hours_per_week),
    payRate: row.pay_rate === null || row.pay_rate === undefined ? '' : Number(row.pay_rate),
    jobCheckReference: row.job_check_reference || '',
    jobCheckId: row.job_check_id || '',
    visaConditions: row.visa_conditions || '',
    responsibleManager: row.responsible_manager || '',
    status: row.status || 'Active',
    adviserReviewStatus: row.adviser_review_status || 'Needs review',
    employerNotes: row.employer_notes || '',
    internalNotes: row.internal_notes || '',
    createdBy: row.created_by || '',
    updatedBy: row.updated_by || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapCommercialJobCheck(row = {}) {
  return {
    id: row.id || '',
    commercialClientId: row.commercial_client_id || '',
    referenceNumber: row.reference_number || '',
    roleTitle: row.role_title || '',
    skillLevel: row.skill_level || '',
    workLocation: row.work_location || '',
    payRateMin: row.pay_rate_min === null || row.pay_rate_min === undefined ? '' : Number(row.pay_rate_min),
    payRateMax: row.pay_rate_max === null || row.pay_rate_max === undefined ? '' : Number(row.pay_rate_max),
    payFrequency: row.pay_frequency || 'Hourly',
    positionsApproved: row.positions_approved === null || row.positions_approved === undefined ? 1 : Number(row.positions_approved),
    positionsUsed: row.positions_used === null || row.positions_used === undefined ? 0 : Number(row.positions_used),
    issueDate: toDateOnly(row.issue_date),
    expiryDate: toDateOnly(row.expiry_date),
    status: row.status || 'Active',
    employerNotes: row.employer_notes || '',
    internalNotes: row.internal_notes || '',
    adviserReviewStatus: row.adviser_review_status || 'Needs review',
    createdBy: row.created_by || '',
    updatedBy: row.updated_by || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapCommercialComplianceItem(row = {}) {
  return {
    id: row.id || '',
    commercialClientId: row.commercial_client_id || '',
    workerId: row.worker_id || '',
    title: row.title || '',
    category: row.category || 'General compliance',
    status: row.status || 'Open',
    dueDate: toDateOnly(row.due_date),
    completedDate: toDateOnly(row.completed_date),
    employerNotes: row.employer_notes || '',
    internalNotes: row.internal_notes || '',
    adviserReviewStatus: row.adviser_review_status || 'Needs review',
    createdBy: row.created_by || '',
    updatedBy: row.updated_by || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapCommercialDocument(row = {}) {
  return {
    id: row.id || '',
    commercialClientId: row.commercial_client_id || '',
    workerId: row.worker_id || '',
    title: row.title || '',
    category: row.category || 'Compliance',
    documentUrl: row.document_url || '',
    blobKey: row.blob_key || '',
    fileName: row.file_name || '',
    mimeType: row.mime_type || '',
    sizeBytes: row.size_bytes === null || row.size_bytes === undefined ? 0 : Number(row.size_bytes),
    uploadedByType: row.uploaded_by_type || '',
    expiryDate: toDateOnly(row.expiry_date),
    notes: row.notes || '',
    visibleToEmployer: row.visible_to_employer !== false,
    createdBy: row.created_by || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapCommercialAudit(row = {}) {
  return {
    id: row.id || '',
    commercialClientId: row.commercial_client_id || '',
    recordType: row.record_type || '',
    recordId: row.record_id || '',
    action: row.action || '',
    changedBy: row.changed_by || '',
    changedByType: row.changed_by_type || '',
    summary: row.summary || '',
    changes: parseJsonObject(row.changes),
    createdAt: row.created_at || '',
  };
}

function mapCommercialClient(row = {}, portalUsers = [], workers = [], jobChecks = [], complianceItems = [], documents = [], auditLog = []) {
  return {
    id: row.id || '',
    legalName: row.legal_name || '',
    tradingName: row.trading_name || '',
    nzbn: row.nzbn || '',
    companyNumber: row.company_number || '',
    gstNumber: row.gst_number || '',
    irdNumber: row.ird_number || '',
    industry: row.industry || '',
    businessDescription: row.business_description || '',
    address: row.address || '',
    primaryContactName: row.primary_contact_name || '',
    primaryContactEmail: row.primary_contact_email || '',
    primaryContactPhone: row.primary_contact_phone || '',
    primaryAdviserId: row.primary_adviser_id || '',
    backupAdviserId: row.backup_adviser_id || '',
    clientStatus: row.client_status || 'Active',
    matterName: row.matter_name || '',
    caseType: row.case_type || 'Commercial / Employer',
    priority: row.priority || 'Normal',
    nextAction: row.next_action || '',
    nextActionDue: toDateOnly(row.next_action_due),
    matterStatus: normaliseMatterStatus(row.matter_status, row.client_status, row.next_action),
    matterReviewDate: toDateOnly(row.matter_review_date),
    matterActivity: parseMatterActivity(row.matter_activity),
    sharepointFolderUrl: row.sharepoint_folder_url || '',
    oneLawClientNumber: row.one_law_client_number || '',
    accreditationType: row.accreditation_type || '',
    accreditationStatus: row.accreditation_status || 'Not recorded',
    accreditationApprovalDate: toDateOnly(row.accreditation_approval_date),
    accreditationExpiryDate: toDateOnly(row.accreditation_expiry_date),
    accreditationRenewalDate: toDateOnly(row.accreditation_renewal_date),
    accreditationNotes: row.accreditation_notes || '',
    complianceSummary: row.compliance_summary || '',
    internalNotes: row.internal_notes || '',
    portalEnabled: Boolean(row.portal_enabled),
    reminderNotificationsEnabled: row.reminder_notifications_enabled !== false,
    portalLastAccessedAt: row.portal_last_accessed_at || '',
    portalUsers: portalUsers.filter((item) => item.commercial_client_id === row.id).map(mapCommercialPortalUser),
    workers: workers.filter((item) => item.commercial_client_id === row.id).map(mapCommercialWorker),
    jobChecks: jobChecks.filter((item) => item.commercial_client_id === row.id).map(mapCommercialJobCheck),
    complianceItems: complianceItems.filter((item) => item.commercial_client_id === row.id).map(mapCommercialComplianceItem),
    documents: documents.filter((item) => item.commercial_client_id === row.id).map(mapCommercialDocument),
    auditLog: auditLog.filter((item) => item.commercial_client_id === row.id).map(mapCommercialAudit),
    accreditationQuestionnaires: (row.__accreditation_questionnaires || []),
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapEmployerAccreditationQuestionnaire(row = {}) {
  return {
    id: row.id || '', commercialClientId: row.commercial_client_id || '', status: row.status || 'Submitted', contactFirstName: row.contact_first_name || '', contactLastName: row.contact_last_name || '',
    contactEmail: row.contact_email || '', contactPhone: row.contact_phone || '', legalName: row.legal_name || '', tradingName: row.trading_name || '',
    nzbn: row.nzbn || '', companyNumber: row.company_number || '', gstNumber: row.gst_number || '', irdNumber: row.ird_number || '',
    applicationType: row.accreditation_application_type || '', accreditationType: row.accreditation_type || '', currentAccreditationExpiry: toDateOnly(row.current_accreditation_expiry),
    businessOperationLength: row.business_operation_length || '', viabilityBasis: row.viability_basis || '', keyPeople: Array.isArray(row.key_people) ? row.key_people : [],
    declarations: row.declarations && typeof row.declarations === 'object' ? row.declarations : {}, uploadedFiles: Array.isArray(row.uploaded_files) ? row.uploaded_files : [],
    duplicateFlags: row.duplicate_flags && typeof row.duplicate_flags === 'object' ? row.duplicate_flags : {}, rawPayload: row.raw_payload && typeof row.raw_payload === 'object' ? row.raw_payload : {},
    review: row.review && typeof row.review === 'object' ? row.review : {}, reviewRevision: Number(row.review_revision || 0),
    submittedAt: row.submitted_at || row.created_at || '', updatedAt: row.updated_at || '',
  };
}

async function readCommercialClients(database = db()) {
  const [clients, portalUsers, workers, jobChecks, complianceItems, documents, auditLog, accreditationQuestionnaires] = await Promise.all([
    database.sql`SELECT id, legal_name, trading_name, nzbn, company_number, gst_number, ird_number, industry, business_description, address, primary_contact_name, primary_contact_email, primary_contact_phone, primary_adviser_id, backup_adviser_id, client_status, matter_name, case_type, priority, next_action, next_action_due, matter_status, matter_review_date, matter_activity, sharepoint_folder_url, one_law_client_number, accreditation_type, accreditation_status, accreditation_approval_date, accreditation_expiry_date, accreditation_renewal_date, accreditation_notes, compliance_summary, internal_notes, portal_enabled, reminder_notifications_enabled, portal_last_accessed_at, created_at, updated_at FROM commercial_clients ORDER BY updated_at DESC, legal_name ASC`,
    database.sql`SELECT id, commercial_client_id, name, email, role, active, access_code_hash, last_accessed_at, created_at, updated_at FROM commercial_portal_users ORDER BY active DESC, name ASC`,
    database.sql`SELECT id, commercial_client_id, full_name, email, phone, job_title, work_location, visa_type, visa_start_date, visa_expiry_date, passport_expiry_date, employment_start_date, employment_end_date, hours_per_week, pay_rate, job_check_reference, job_check_id, visa_conditions, responsible_manager, status, adviser_review_status, employer_notes, internal_notes, created_by, updated_by, created_at, updated_at FROM commercial_workers ORDER BY status ASC, visa_expiry_date ASC NULLS LAST, full_name ASC`,
    database.sql`SELECT id, commercial_client_id, reference_number, role_title, skill_level, work_location, pay_rate_min, pay_rate_max, pay_frequency, positions_approved, positions_used, issue_date, expiry_date, status, employer_notes, internal_notes, adviser_review_status, created_by, updated_by, created_at, updated_at FROM commercial_job_checks ORDER BY status ASC, expiry_date ASC NULLS LAST, role_title ASC`,
    database.sql`SELECT id, commercial_client_id, worker_id, title, category, status, due_date, completed_date, employer_notes, internal_notes, adviser_review_status, created_by, updated_by, created_at, updated_at FROM commercial_compliance_items ORDER BY status ASC, due_date ASC NULLS LAST, created_at DESC`,
    database.sql`SELECT id, commercial_client_id, worker_id, title, category, document_url, blob_key, file_name, mime_type, size_bytes, uploaded_by_type, expiry_date, notes, visible_to_employer, created_by, created_at, updated_at FROM commercial_documents ORDER BY expiry_date ASC NULLS LAST, created_at DESC`,
    database.sql`SELECT id, commercial_client_id, record_type, record_id, action, changed_by, changed_by_type, summary, changes, created_at FROM commercial_audit_log ORDER BY created_at DESC LIMIT 1000`,
    database.sql`SELECT id, commercial_client_id, status, contact_first_name, contact_last_name, contact_email, contact_phone, legal_name, trading_name, nzbn, company_number, gst_number, ird_number, accreditation_application_type, accreditation_type, current_accreditation_expiry, business_operation_length, viability_basis, key_people, declarations, uploaded_files, duplicate_flags, raw_payload, review, review_revision, submitted_at, created_at, updated_at FROM employer_accreditation_questionnaires ORDER BY submitted_at DESC`,
  ]);
  return clients.map((row) => {
    row.__accreditation_questionnaires = accreditationQuestionnaires.filter((item) => item.commercial_client_id === row.id).map(mapEmployerAccreditationQuestionnaire);
    return mapCommercialClient(row, portalUsers, workers, jobChecks, complianceItems, documents, auditLog);
  });
}

async function readCommercialClientById(commercialClientId, database = db()) {
  const all = await readCommercialClients(database);
  const client = all.find((item) => item.id === commercialClientId);
  if (!client) throw new Error('Commercial client could not be found.');
  return client;
}

async function saveCommercialClient(input = {}, authUser = null) {
  const database = db();
  const id = isUuid(input.id) ? input.id : null;
  const legalName = cleanCommercialText(input.legalName || input.legal_name, 500);
  if (!legalName) throw new Error('Enter the commercial client legal name.');
  const actor = commercialActor(authUser);
  const values = {
    legalName,
    tradingName: cleanCommercialText(input.tradingName || input.trading_name, 500),
    nzbn: cleanCommercialText(input.nzbn, 100),
    companyNumber: cleanCommercialText(input.companyNumber || input.company_number, 100),
    gstNumber: cleanCommercialText(input.gstNumber || input.gst_number, 100),
    irdNumber: cleanCommercialText(input.irdNumber || input.ird_number, 100),
    industry: cleanCommercialText(input.industry, 300),
    businessDescription: cleanCommercialText(input.businessDescription || input.business_description, 6000),
    address: cleanCommercialText(input.address, 2000),
    primaryContactName: cleanCommercialText(input.primaryContactName || input.primary_contact_name, 500),
    primaryContactEmail: cleanCommercialText(input.primaryContactEmail || input.primary_contact_email, 500).toLowerCase(),
    primaryContactPhone: cleanCommercialText(input.primaryContactPhone || input.primary_contact_phone, 200),
    primaryAdviserId: nullableUuid(input.primaryAdviserId || input.primary_adviser_id),
    backupAdviserId: nullableUuid(input.backupAdviserId || input.backup_adviser_id),
    clientStatus: normaliseCommercialStatus(input.clientStatus || input.client_status, ['Active', 'On hold', 'Closed'], 'Active'),
    matterName: cleanCommercialText(input.matterName || input.matter_name, 1000),
    caseType: cleanCommercialText(input.caseType || input.case_type, 300) || 'Commercial / Employer',
    priority: normaliseCommercialStatus(input.priority, ['Normal', 'High', 'Urgent'], 'Normal'),
    nextAction: cleanCommercialText(input.nextAction || input.next_action, 2400),
    nextActionDue: nullableDate(input.nextActionDue || input.next_action_due),
    matterStatus: normaliseMatterStatus(input.matterStatus || input.matter_status, input.clientStatus || input.client_status, input.nextAction || input.next_action),
    matterReviewDate: nullableDate(input.matterReviewDate || input.matter_review_date),
    matterActivity: normaliseMatterActivity(input.matterActivity || input.matter_activity),
    sharepointFolderUrl: cleanCommercialText(input.sharepointFolderUrl || input.sharepoint_folder_url, 2000),
    oneLawClientNumber: cleanCommercialText(input.oneLawClientNumber || input.one_law_client_number, 200),
    accreditationType: cleanCommercialText(input.accreditationType || input.accreditation_type, 300),
    accreditationStatus: normaliseCommercialStatus(input.accreditationStatus || input.accreditation_status, ['Not recorded', 'Preparing', 'Submitted', 'Accredited', 'Suspended', 'Expired'], 'Not recorded'),
    accreditationApprovalDate: nullableDate(input.accreditationApprovalDate || input.accreditation_approval_date),
    accreditationExpiryDate: nullableDate(input.accreditationExpiryDate || input.accreditation_expiry_date),
    accreditationRenewalDate: nullableDate(input.accreditationRenewalDate || input.accreditation_renewal_date),
    accreditationNotes: cleanCommercialText(input.accreditationNotes || input.accreditation_notes, 12000),
    complianceSummary: cleanCommercialText(input.complianceSummary || input.compliance_summary, 12000),
    internalNotes: cleanCommercialText(input.internalNotes || input.internal_notes, 12000),
    portalEnabled: Boolean(input.portalEnabled ?? input.portal_enabled),
    reminderNotificationsEnabled: input.reminderNotificationsEnabled ?? input.reminder_notifications_enabled ?? true,
  };
  let savedId = id;
  if (id) {
    await database.sql`
      UPDATE commercial_clients SET
        legal_name=${values.legalName}, trading_name=${values.tradingName}, nzbn=${values.nzbn}, company_number=${values.companyNumber}, gst_number=${values.gstNumber}, ird_number=${values.irdNumber},
        industry=${values.industry}, business_description=${values.businessDescription}, address=${values.address},
        primary_contact_name=${values.primaryContactName}, primary_contact_email=${values.primaryContactEmail}, primary_contact_phone=${values.primaryContactPhone},
        primary_adviser_id=${values.primaryAdviserId}, backup_adviser_id=${values.backupAdviserId}, client_status=${values.clientStatus},
        matter_name=${values.matterName}, case_type=${values.caseType}, priority=${values.priority}, next_action=${values.nextAction},
        next_action_due=${values.nextActionDue}, matter_status=${values.matterStatus}, matter_review_date=${values.matterReviewDate}, matter_activity=${JSON.stringify(values.matterActivity)}::jsonb,
        sharepoint_folder_url=${values.sharepointFolderUrl}, one_law_client_number=${values.oneLawClientNumber}, accreditation_type=${values.accreditationType},
        accreditation_status=${values.accreditationStatus}, accreditation_approval_date=${values.accreditationApprovalDate}, accreditation_expiry_date=${values.accreditationExpiryDate},
        accreditation_renewal_date=${values.accreditationRenewalDate}, accreditation_notes=${values.accreditationNotes}, compliance_summary=${values.complianceSummary},
        internal_notes=${values.internalNotes}, portal_enabled=${values.portalEnabled}, reminder_notifications_enabled=${Boolean(values.reminderNotificationsEnabled)}, updated_at=NOW()
      WHERE id=${id}`;
    await recordCommercialAudit(id, 'commercial_client', id, 'updated', actor, 'CRM adviser', `Updated commercial client ${legalName}.`, {});
  } else {
    const rows = await database.sql`
      INSERT INTO commercial_clients (
        legal_name, trading_name, nzbn, company_number, gst_number, ird_number, industry, business_description, address,
        primary_contact_name, primary_contact_email, primary_contact_phone, primary_adviser_id, backup_adviser_id,
        client_status, matter_name, case_type, priority, next_action, next_action_due, matter_status, matter_review_date, matter_activity,
        sharepoint_folder_url, one_law_client_number, accreditation_type, accreditation_status,
        accreditation_approval_date, accreditation_expiry_date, accreditation_renewal_date, accreditation_notes,
        compliance_summary, internal_notes, portal_enabled, reminder_notifications_enabled
      ) VALUES (
        ${values.legalName}, ${values.tradingName}, ${values.nzbn}, ${values.companyNumber}, ${values.gstNumber}, ${values.irdNumber}, ${values.industry}, ${values.businessDescription}, ${values.address},
        ${values.primaryContactName}, ${values.primaryContactEmail}, ${values.primaryContactPhone}, ${values.primaryAdviserId}, ${values.backupAdviserId},
        ${values.clientStatus}, ${values.matterName}, ${values.caseType}, ${values.priority}, ${values.nextAction}, ${values.nextActionDue}, ${values.matterStatus}, ${values.matterReviewDate}, ${JSON.stringify(values.matterActivity)}::jsonb,
        ${values.sharepointFolderUrl}, ${values.oneLawClientNumber}, ${values.accreditationType}, ${values.accreditationStatus},
        ${values.accreditationApprovalDate}, ${values.accreditationExpiryDate}, ${values.accreditationRenewalDate}, ${values.accreditationNotes},
        ${values.complianceSummary}, ${values.internalNotes}, ${values.portalEnabled}, ${Boolean(values.reminderNotificationsEnabled)}
      ) RETURNING id`;
    savedId = rows[0]?.id;
    await recordCommercialAudit(savedId, 'commercial_client', savedId, 'created', actor, 'CRM adviser', `Created commercial client ${legalName}.`, {});
  }
  return readCommercialClientById(savedId, database);
}

async function deleteCommercialClient(commercialClientId) {
  if (!isUuid(commercialClientId)) return;
  const database = db();
  const documents = await database.sql`SELECT blob_key FROM commercial_documents WHERE commercial_client_id=${commercialClientId} AND blob_key IS NOT NULL`;
  await database.sql`DELETE FROM commercial_clients WHERE id=${commercialClientId}`;
  const store = getStore(COMMERCIAL_DOCUMENT_STORE);
  for (const document of documents) {
    try { await store.delete(document.blob_key); } catch (error) { console.warn('Commercial document blob cleanup failed', error?.message || error); }
  }
}

async function saveCommercialPortalUser(commercialClientId, input = {}, authUser = null) {
  if (!isUuid(commercialClientId)) throw new Error('Save the commercial client before adding portal users.');
  const database = db();
  const id = isUuid(input.id) ? input.id : null;
  const name = cleanCommercialText(input.name, 500);
  const email = normaliseCommercialPortalEmail(input.email);
  const role = normaliseCommercialStatus(input.role, ['Company Admin', 'Company User', 'Read Only'], 'Company User');
  const newAccessCode = cleanCommercialText(input.newAccessCode || input.accessCode, 200);
  const active = input.active !== false;
  if (!name || !email) throw new Error('Portal user name and email are required.');
  if (!isValidEmailAddress(email)) throw new Error('Enter a valid employer portal email address.');
  if (!id && newAccessCode.length < 8) throw new Error('Set an initial portal access code of at least 8 characters.');
  if (id && newAccessCode && newAccessCode.length < 8) throw new Error('New access codes must be at least 8 characters.');

  const nextAccessHash = newAccessCode ? hashPortalAccessCode(newAccessCode) : null;
  if (nextAccessHash && !verifyStoredPortalAccessCode(newAccessCode, nextAccessHash)) {
    throw new Error('The portal access code could not be secured correctly. Please try a different code.');
  }

  let savedId = id;
  if (id) {
    await database.sql`
      UPDATE commercial_portal_users SET name=${name}, email=${email}, role=${role}, active=${active},
        access_code_hash=COALESCE(${nextAccessHash}, access_code_hash), updated_at=NOW()
      WHERE id=${id} AND commercial_client_id=${commercialClientId}`;
  } else {
    const rows = await database.sql`
      INSERT INTO commercial_portal_users (commercial_client_id, name, email, role, active, access_code_hash)
      VALUES (${commercialClientId}, ${name}, ${email}, ${role}, ${active}, ${nextAccessHash}) RETURNING id`;
    savedId = rows[0]?.id;
  }

  if (!savedId) throw new Error('The employer portal user could not be saved.');

  // An active portal user should never be left behind a disabled company portal.
  if (active) {
    await database.sql`UPDATE commercial_clients SET portal_enabled=TRUE, updated_at=NOW() WHERE id=${commercialClientId}`;
  }

  const savedRows = await database.sql`
    SELECT access_code_hash, active FROM commercial_portal_users
    WHERE id=${savedId} AND commercial_client_id=${commercialClientId} LIMIT 1`;
  const savedUser = savedRows[0];
  if (!savedUser) throw new Error('The employer portal user could not be reloaded after saving.');
  if (newAccessCode && !verifyStoredPortalAccessCode(newAccessCode, savedUser.access_code_hash)) {
    throw new Error('The employer portal access code did not pass the post-save verification check. Please reset it.');
  }

  await recordCommercialAudit(commercialClientId, 'portal_user', savedId, id ? 'updated' : 'created', commercialActor(authUser), 'CRM adviser', `${id ? 'Updated' : 'Created'} portal user ${name}.`, { role, email, active, accessCodeVerified: Boolean(newAccessCode) });
  return readCommercialClientById(commercialClientId, database);
}

async function deleteCommercialPortalUser(commercialClientId, portalUserId, authUser = null) {
  if (!isUuid(commercialClientId) || !isUuid(portalUserId)) throw new Error('Portal user was not found.');
  const database = db();
  const rows = await database.sql`SELECT name FROM commercial_portal_users WHERE id=${portalUserId} AND commercial_client_id=${commercialClientId} LIMIT 1`;
  await database.sql`DELETE FROM commercial_portal_users WHERE id=${portalUserId} AND commercial_client_id=${commercialClientId}`;
  await recordCommercialAudit(commercialClientId, 'portal_user', portalUserId, 'deleted', commercialActor(authUser), 'CRM adviser', `Removed portal user ${rows[0]?.name || ''}.`, {});
  return readCommercialClientById(commercialClientId, database);
}

async function resolveCommercialJobCheckLink(database, commercialClientId, input = {}) {
  const requestedId = nullableUuid(input.jobCheckId || input.job_check_id);
  const requestedReference = cleanCommercialText(input.jobCheckReference || input.job_check_reference, 300);
  let rows = [];
  if (requestedId) {
    rows = await database.sql`SELECT id, reference_number FROM commercial_job_checks WHERE id=${requestedId} AND commercial_client_id=${commercialClientId} AND status <> 'Archived' LIMIT 1`;
  } else if (requestedReference) {
    rows = await database.sql`SELECT id, reference_number FROM commercial_job_checks WHERE commercial_client_id=${commercialClientId} AND LOWER(BTRIM(reference_number))=${requestedReference.toLowerCase()} AND status <> 'Archived' ORDER BY updated_at DESC LIMIT 1`;
  }
  return rows[0] ? { id: rows[0].id, reference: rows[0].reference_number || requestedReference } : { id: null, reference: requestedReference };
}

async function syncCommercialJobCheckUsage(commercialClientId, database = db()) {
  await database.sql`UPDATE commercial_job_checks j SET positions_used=usage.used, updated_at=NOW()
    FROM (SELECT j2.id, COUNT(w.id)::int AS used FROM commercial_job_checks j2
      LEFT JOIN commercial_workers w ON w.job_check_id=j2.id AND w.status IN ('Active','Upcoming')
      WHERE j2.commercial_client_id=${commercialClientId} GROUP BY j2.id) usage
    WHERE j.id=usage.id AND j.commercial_client_id=${commercialClientId}`;
  await database.sql`UPDATE commercial_job_checks SET status='Fully used', updated_at=NOW()
    WHERE commercial_client_id=${commercialClientId} AND status='Active' AND positions_used >= positions_approved`;
  await database.sql`UPDATE commercial_job_checks SET status='Active', updated_at=NOW()
    WHERE commercial_client_id=${commercialClientId} AND status='Fully used' AND positions_used < positions_approved`;
}

async function ensureCommercialJobCheckCapacity(database, commercialClientId, jobCheckId, workerId, workerStatus) {
  if (!jobCheckId || !['Active', 'Upcoming'].includes(workerStatus)) return;
  if (workerId) {
    const currentRows = await database.sql`SELECT job_check_id, status FROM commercial_workers WHERE id=${workerId} AND commercial_client_id=${commercialClientId} LIMIT 1`;
    const current = currentRows[0];
    if (String(current?.job_check_id || '') === String(jobCheckId) && ['Active', 'Upcoming'].includes(current?.status)) return;
  }
  const rows = await database.sql`SELECT j.positions_approved, COUNT(w.id)::int AS positions_used
    FROM commercial_job_checks j
    LEFT JOIN commercial_workers w ON w.job_check_id=j.id AND w.status IN ('Active','Upcoming') AND (${workerId}::uuid IS NULL OR w.id<>${workerId}::uuid)
    WHERE j.id=${jobCheckId} AND j.commercial_client_id=${commercialClientId} AND j.status NOT IN ('Archived','Withdrawn')
    GROUP BY j.id, j.positions_approved LIMIT 1`;
  const row = rows[0];
  if (!row) throw new Error('The selected Job Check is no longer available.');
  if (Number(row.positions_used || 0) >= Number(row.positions_approved || 0)) {
    throw new Error('All approved positions under the selected Job Check are already linked to active or upcoming workers.');
  }
}

function commercialWorkerValues(input = {}, actorType = 'CRM adviser') {
  return {
    email: cleanCommercialText(input.email, 500).toLowerCase(), phone: cleanCommercialText(input.phone, 200),
    jobTitle: cleanCommercialText(input.jobTitle || input.job_title, 500), workLocation: cleanCommercialText(input.workLocation || input.work_location, 500),
    visaType: cleanCommercialText(input.visaType || input.visa_type, 300), visaStartDate: nullableDate(input.visaStartDate || input.visa_start_date),
    visaExpiryDate: nullableDate(input.visaExpiryDate || input.visa_expiry_date), passportExpiryDate: nullableDate(input.passportExpiryDate || input.passport_expiry_date),
    employmentStartDate: nullableDate(input.employmentStartDate || input.employment_start_date), employmentEndDate: nullableDate(input.employmentEndDate || input.employment_end_date),
    hoursPerWeek: nullableCommercialNumber(input.hoursPerWeek ?? input.hours_per_week), payRate: nullableCommercialNumber(input.payRate ?? input.pay_rate),
    visaConditions: cleanCommercialText(input.visaConditions || input.visa_conditions, 6000),
    responsibleManager: cleanCommercialText(input.responsibleManager || input.responsible_manager, 500),
    status: normaliseCommercialStatus(input.status, ['Active', 'Upcoming', 'Former', 'Archived'], 'Active'),
    adviserReviewStatus: actorType === 'Employer portal' ? 'Needs review' : normaliseCommercialStatus(input.adviserReviewStatus || input.adviser_review_status, ['Needs review', 'Reviewed', 'Issue identified'], 'Reviewed'),
    employerNotes: cleanCommercialText(input.employerNotes || input.employer_notes, 12000),
    internalNotes: actorType === 'Employer portal' ? '' : cleanCommercialText(input.internalNotes || input.internal_notes, 12000),
  };
}

async function saveCommercialWorker(commercialClientId, input = {}, authUser = null, actorType = 'CRM adviser') {
  if (!isUuid(commercialClientId)) throw new Error('Save the commercial client before adding workers.');
  const database = db();
  const id = isUuid(input.id) ? input.id : null;
  const fullName = cleanCommercialText(input.fullName || input.full_name, 500);
  if (!fullName) throw new Error('Enter the worker name.');
  const actor = actorType === 'Employer portal' ? cleanCommercialText(authUser?.email || authUser?.name || 'Employer portal user', 300) : commercialActor(authUser);
  const values = commercialWorkerValues(input, actorType);
  const jobCheck = await resolveCommercialJobCheckLink(database, commercialClientId, input);
  await ensureCommercialJobCheckCapacity(database, commercialClientId, jobCheck.id, id, values.status);
  let savedId = id;
  if (id) {
    await database.sql`UPDATE commercial_workers SET full_name=${fullName}, email=${values.email}, phone=${values.phone}, job_title=${values.jobTitle}, work_location=${values.workLocation},
      visa_type=${values.visaType}, visa_start_date=${values.visaStartDate}, visa_expiry_date=${values.visaExpiryDate}, passport_expiry_date=${values.passportExpiryDate},
      employment_start_date=${values.employmentStartDate}, employment_end_date=${values.employmentEndDate}, hours_per_week=${values.hoursPerWeek}, pay_rate=${values.payRate},
      job_check_reference=${jobCheck.reference}, job_check_id=${jobCheck.id}, visa_conditions=${values.visaConditions}, responsible_manager=${values.responsibleManager}, status=${values.status},
      adviser_review_status=${values.adviserReviewStatus}, employer_notes=${values.employerNotes},
      internal_notes=CASE WHEN ${actorType}='Employer portal' THEN internal_notes ELSE ${values.internalNotes} END,
      updated_by=${actor}, updated_at=NOW() WHERE id=${id} AND commercial_client_id=${commercialClientId}`;
  } else {
    const rows = await database.sql`INSERT INTO commercial_workers (commercial_client_id, full_name, email, phone, job_title, work_location, visa_type, visa_start_date, visa_expiry_date,
      passport_expiry_date, employment_start_date, employment_end_date, hours_per_week, pay_rate, job_check_reference, job_check_id, visa_conditions, responsible_manager,
      status, adviser_review_status, employer_notes, internal_notes, created_by, updated_by)
      VALUES (${commercialClientId}, ${fullName}, ${values.email}, ${values.phone}, ${values.jobTitle}, ${values.workLocation}, ${values.visaType}, ${values.visaStartDate}, ${values.visaExpiryDate},
      ${values.passportExpiryDate}, ${values.employmentStartDate}, ${values.employmentEndDate}, ${values.hoursPerWeek}, ${values.payRate}, ${jobCheck.reference}, ${jobCheck.id}, ${values.visaConditions}, ${values.responsibleManager},
      ${values.status}, ${values.adviserReviewStatus}, ${values.employerNotes}, ${values.internalNotes}, ${actor}, ${actor}) RETURNING id`;
    savedId = rows[0]?.id;
  }
  await syncCommercialJobCheckUsage(commercialClientId, database);
  await recordCommercialAudit(commercialClientId, 'worker', savedId, id ? 'updated' : 'created', actor, actorType, `${id ? 'Updated' : 'Created'} worker ${fullName}.`, { visaExpiryDate: values.visaExpiryDate, status: values.status, jobCheckReference: jobCheck.reference });
  return readCommercialClientById(commercialClientId, database);
}

async function importCommercialWorkers(commercialClientId, workers = [], authUser = null, actorType = 'CRM adviser') {
  if (!isUuid(commercialClientId)) throw new Error('Save the commercial client before importing workers.');
  if (!Array.isArray(workers) || !workers.length) throw new Error('No worker rows were supplied.');
  if (workers.length > 500) throw new Error('A maximum of 500 worker rows can be imported at once.');
  const database = db();
  const actor = actorType === 'Employer portal' ? cleanCommercialText(authUser?.email || authUser?.name || 'Employer portal user', 300) : commercialActor(authUser);
  const existing = await database.sql`SELECT LOWER(COALESCE(email,'')) AS email_key, LOWER(BTRIM(full_name)) AS name_key, COALESCE(visa_expiry_date::text,'') AS expiry_key FROM commercial_workers WHERE commercial_client_id=${commercialClientId} AND status <> 'Archived'`;
  const seen = new Set(existing.map((row) => `${row.email_key || ''}|${row.name_key || ''}|${row.expiry_key || ''}`));
  let imported = 0; let skipped = 0; const errors = [];
  for (let index = 0; index < workers.length; index += 1) {
    const input = workers[index] || {};
    const fullName = cleanCommercialText(input.fullName || input.full_name, 500);
    if (!fullName) { errors.push(`Row ${index + 2}: Full Name is required.`); continue; }
    const values = commercialWorkerValues(input, actorType);
    const key = `${values.email}|${fullName.toLowerCase()}|${values.visaExpiryDate || ''}`;
    if (seen.has(key)) { skipped += 1; continue; }
    const jobCheck = await resolveCommercialJobCheckLink(database, commercialClientId, input);
    try {
      await ensureCommercialJobCheckCapacity(database, commercialClientId, jobCheck.id, null, values.status);
    } catch (error) {
      errors.push(`Row ${index + 2}: ${String(error?.message || error)}`);
      continue;
    }
    await database.sql`INSERT INTO commercial_workers (commercial_client_id, full_name, email, phone, job_title, work_location, visa_type, visa_start_date, visa_expiry_date,
      passport_expiry_date, employment_start_date, employment_end_date, hours_per_week, pay_rate, job_check_reference, job_check_id, visa_conditions, responsible_manager,
      status, adviser_review_status, employer_notes, internal_notes, created_by, updated_by)
      VALUES (${commercialClientId}, ${fullName}, ${values.email}, ${values.phone}, ${values.jobTitle}, ${values.workLocation}, ${values.visaType}, ${values.visaStartDate}, ${values.visaExpiryDate},
      ${values.passportExpiryDate}, ${values.employmentStartDate}, ${values.employmentEndDate}, ${values.hoursPerWeek}, ${values.payRate}, ${jobCheck.reference}, ${jobCheck.id}, ${values.visaConditions}, ${values.responsibleManager},
      ${values.status}, ${values.adviserReviewStatus}, ${values.employerNotes}, ${values.internalNotes}, ${actor}, ${actor})`;
    seen.add(key); imported += 1;
  }
  await syncCommercialJobCheckUsage(commercialClientId, database);
  await recordCommercialAudit(commercialClientId, 'worker_import', null, 'imported', actor, actorType, `Imported ${imported} worker record${imported === 1 ? '' : 's'}${skipped ? `; skipped ${skipped} duplicate${skipped === 1 ? '' : 's'}` : ''}.`, { imported, skipped, errors: errors.slice(0, 20) });
  return { commercialClient: await readCommercialClientById(commercialClientId, database), importResult: { imported, skipped, errors } };
}

async function archiveCommercialWorker(commercialClientId, workerId, authUser = null, actorType = 'CRM adviser') {
  if (!isUuid(commercialClientId) || !isUuid(workerId)) throw new Error('Worker was not found.');
  const database = db();
  const actor = actorType === 'Employer portal' ? cleanCommercialText(authUser?.email || authUser?.name || 'Employer portal user', 300) : commercialActor(authUser);
  const rows = await database.sql`SELECT full_name FROM commercial_workers WHERE id=${workerId} AND commercial_client_id=${commercialClientId} LIMIT 1`;
  await database.sql`UPDATE commercial_workers SET status='Archived', updated_by=${actor}, updated_at=NOW() WHERE id=${workerId} AND commercial_client_id=${commercialClientId}`;
  await syncCommercialJobCheckUsage(commercialClientId, database);
  await recordCommercialAudit(commercialClientId, 'worker', workerId, 'archived', actor, actorType, `Archived worker ${rows[0]?.full_name || ''}.`, {});
  return readCommercialClientById(commercialClientId, database);
}

async function saveCommercialJobCheck(commercialClientId, input = {}, authUser = null, actorType = 'CRM adviser') {
  if (!isUuid(commercialClientId)) throw new Error('Save the commercial client before adding Job Checks.');
  const database = db();
  const id = isUuid(input.id) ? input.id : null;
  const referenceNumber = cleanCommercialText(input.referenceNumber || input.reference_number, 300);
  const roleTitle = cleanCommercialText(input.roleTitle || input.role_title, 500);
  const issueDate = nullableDate(input.issueDate || input.issue_date);
  if (!referenceNumber || !roleTitle || !issueDate) throw new Error('Job Check reference, approved role and issue date are required.');
  const expiryDate = addCalendarMonthsDate(issueDate, 6);
  const actor = actorType === 'Employer portal' ? cleanCommercialText(authUser?.email || authUser?.name || 'Employer portal user', 300) : commercialActor(authUser);
  const status = normaliseCommercialStatus(input.status, ['Active', 'Fully used', 'Withdrawn', 'Archived'], 'Active');
  const review = actorType === 'Employer portal' ? 'Needs review' : normaliseCommercialStatus(input.adviserReviewStatus || input.adviser_review_status, ['Needs review', 'Reviewed', 'Issue identified'], 'Reviewed');
  const positionsApproved = Math.max(1, Math.trunc(Number(input.positionsApproved ?? input.positions_approved ?? 1) || 1));
  const positionsUsed = Math.max(0, Math.min(positionsApproved, Math.trunc(Number(input.positionsUsed ?? input.positions_used ?? 0) || 0)));
  const values = {
    referenceNumber,
    roleTitle,
    skillLevel: cleanCommercialText(input.skillLevel || input.skill_level, 50),
    workLocation: cleanCommercialText(input.workLocation || input.work_location, 500),
    payRateMin: nullableCommercialNumber(input.payRateMin ?? input.pay_rate_min),
    payRateMax: nullableCommercialNumber(input.payRateMax ?? input.pay_rate_max),
    payFrequency: normaliseCommercialStatus(input.payFrequency || input.pay_frequency, ['Hourly', 'Annual salary'], 'Hourly'),
    positionsApproved,
    positionsUsed,
    issueDate,
    expiryDate,
    status,
    employerNotes: cleanCommercialText(input.employerNotes || input.employer_notes, 12000),
    internalNotes: actorType === 'Employer portal' ? '' : cleanCommercialText(input.internalNotes || input.internal_notes, 12000),
    adviserReviewStatus: review,
  };
  let savedId = id;
  if (id) {
    await database.sql`
      UPDATE commercial_job_checks SET reference_number=${values.referenceNumber}, role_title=${values.roleTitle}, skill_level=${values.skillLevel},
        work_location=${values.workLocation}, pay_rate_min=${values.payRateMin}, pay_rate_max=${values.payRateMax}, pay_frequency=${values.payFrequency},
        positions_approved=${values.positionsApproved}, positions_used=${values.positionsUsed}, issue_date=${values.issueDate}, expiry_date=${values.expiryDate},
        status=${values.status}, employer_notes=${values.employerNotes},
        internal_notes=CASE WHEN ${actorType}='Employer portal' THEN internal_notes ELSE ${values.internalNotes} END,
        adviser_review_status=${values.adviserReviewStatus}, updated_by=${actor}, updated_at=NOW()
      WHERE id=${id} AND commercial_client_id=${commercialClientId}`;
  } else {
    const rows = await database.sql`
      INSERT INTO commercial_job_checks (commercial_client_id, reference_number, role_title, skill_level, work_location, pay_rate_min, pay_rate_max,
        pay_frequency, positions_approved, positions_used, issue_date, expiry_date, status, employer_notes, internal_notes, adviser_review_status, created_by, updated_by)
      VALUES (${commercialClientId}, ${values.referenceNumber}, ${values.roleTitle}, ${values.skillLevel}, ${values.workLocation}, ${values.payRateMin}, ${values.payRateMax},
        ${values.payFrequency}, ${values.positionsApproved}, ${values.positionsUsed}, ${values.issueDate}, ${values.expiryDate}, ${values.status}, ${values.employerNotes},
        ${values.internalNotes}, ${values.adviserReviewStatus}, ${actor}, ${actor}) RETURNING id`;
    savedId = rows[0]?.id;
  }
  await syncCommercialJobCheckUsage(commercialClientId, database);
  await recordCommercialAudit(commercialClientId, 'job_check', savedId, id ? 'updated' : 'created', actor, actorType, `${id ? 'Updated' : 'Created'} Job Check ${referenceNumber} for ${roleTitle}.`, { issueDate, expiryDate, status });
  return readCommercialClientById(commercialClientId, database);
}

async function archiveCommercialJobCheck(commercialClientId, jobCheckId, authUser = null, actorType = 'CRM adviser') {
  if (!isUuid(commercialClientId) || !isUuid(jobCheckId)) throw new Error('Job Check was not found.');
  const database = db();
  const actor = actorType === 'Employer portal' ? cleanCommercialText(authUser?.email || authUser?.name || 'Employer portal user', 300) : commercialActor(authUser);
  const rows = await database.sql`SELECT reference_number, role_title FROM commercial_job_checks WHERE id=${jobCheckId} AND commercial_client_id=${commercialClientId} LIMIT 1`;
  await database.sql`UPDATE commercial_job_checks SET status='Archived', adviser_review_status=${actorType === 'Employer portal' ? 'Needs review' : 'Reviewed'}, updated_by=${actor}, updated_at=NOW() WHERE id=${jobCheckId} AND commercial_client_id=${commercialClientId}`;
  await database.sql`UPDATE commercial_workers SET job_check_id=NULL, updated_at=NOW() WHERE commercial_client_id=${commercialClientId} AND job_check_id=${jobCheckId}`;
  await syncCommercialJobCheckUsage(commercialClientId, database);
  await recordCommercialAudit(commercialClientId, 'job_check', jobCheckId, 'archived', actor, actorType, `Archived Job Check ${rows[0]?.reference_number || ''} ${rows[0]?.role_title ? `for ${rows[0].role_title}` : ''}.`, {});
  return readCommercialClientById(commercialClientId, database);
}

async function saveCommercialComplianceItem(commercialClientId, input = {}, authUser = null, actorType = 'CRM adviser') {
  if (!isUuid(commercialClientId)) throw new Error('Save the commercial client before adding compliance items.');
  const database = db();
  const id = isUuid(input.id) ? input.id : null;
  const title = cleanCommercialText(input.title, 1000);
  if (!title) throw new Error('Enter a compliance item title.');
  const actor = actorType === 'Employer portal' ? cleanCommercialText(authUser?.email || authUser?.name || 'Employer portal user', 300) : commercialActor(authUser);
  const status = normaliseCommercialStatus(input.status, ['Open', 'In progress', 'Completed', 'Issue', 'Archived'], 'Open');
  const review = actorType === 'Employer portal' ? 'Needs review' : normaliseCommercialStatus(input.adviserReviewStatus || input.adviser_review_status, ['Needs review', 'Reviewed', 'Issue identified'], 'Reviewed');
  let savedId = id;
  if (id) {
    await database.sql`
      UPDATE commercial_compliance_items SET worker_id=${nullableUuid(input.workerId || input.worker_id)}, title=${title}, category=${cleanCommercialText(input.category, 300) || 'General compliance'},
        status=${status}, due_date=${nullableDate(input.dueDate || input.due_date)}, completed_date=${nullableDate(input.completedDate || input.completed_date)},
        employer_notes=${cleanCommercialText(input.employerNotes || input.employer_notes, 12000)},
        internal_notes=CASE WHEN ${actorType}='Employer portal' THEN internal_notes ELSE ${cleanCommercialText(input.internalNotes || input.internal_notes, 12000)} END,
        adviser_review_status=${review}, updated_by=${actor}, updated_at=NOW()
      WHERE id=${id} AND commercial_client_id=${commercialClientId}`;
  } else {
    const rows = await database.sql`
      INSERT INTO commercial_compliance_items (commercial_client_id, worker_id, title, category, status, due_date, completed_date, employer_notes, internal_notes, adviser_review_status, created_by, updated_by)
      VALUES (${commercialClientId}, ${nullableUuid(input.workerId || input.worker_id)}, ${title}, ${cleanCommercialText(input.category, 300) || 'General compliance'}, ${status},
        ${nullableDate(input.dueDate || input.due_date)}, ${nullableDate(input.completedDate || input.completed_date)}, ${cleanCommercialText(input.employerNotes || input.employer_notes, 12000)},
        ${actorType === 'Employer portal' ? '' : cleanCommercialText(input.internalNotes || input.internal_notes, 12000)}, ${review}, ${actor}, ${actor}) RETURNING id`;
    savedId = rows[0]?.id;
  }
  await recordCommercialAudit(commercialClientId, 'compliance', savedId, id ? 'updated' : 'created', actor, actorType, `${id ? 'Updated' : 'Created'} compliance item ${title}.`, { status, dueDate: input.dueDate || input.due_date || '' });
  return readCommercialClientById(commercialClientId, database);
}

async function archiveCommercialComplianceItem(commercialClientId, itemId, authUser = null, actorType = 'CRM adviser') {
  if (!isUuid(commercialClientId) || !isUuid(itemId)) throw new Error('Compliance item was not found.');
  const database = db();
  const actor = actorType === 'Employer portal' ? cleanCommercialText(authUser?.email || authUser?.name || 'Employer portal user', 300) : commercialActor(authUser);
  const rows = await database.sql`SELECT title FROM commercial_compliance_items WHERE id=${itemId} AND commercial_client_id=${commercialClientId} LIMIT 1`;
  await database.sql`UPDATE commercial_compliance_items SET status='Archived', updated_by=${actor}, updated_at=NOW() WHERE id=${itemId} AND commercial_client_id=${commercialClientId}`;
  await recordCommercialAudit(commercialClientId, 'compliance', itemId, 'archived', actor, actorType, `Archived compliance item ${rows[0]?.title || ''}.`, {});
  return readCommercialClientById(commercialClientId, database);
}

async function saveCommercialDocument(commercialClientId, input = {}, authUser = null, actorType = 'CRM adviser') {
  if (!isUuid(commercialClientId)) throw new Error('Save the commercial client before adding documents.');
  const database = db();
  const id = isUuid(input.id) ? input.id : null;
  const title = cleanCommercialText(input.title, 1000);
  if (!title) throw new Error('Enter a document title.');
  const actor = actorType === 'Employer portal' ? cleanCommercialText(authUser?.email || authUser?.name || 'Employer portal user', 300) : commercialActor(authUser);
  let savedId = id;
  if (id) {
    await database.sql`
      UPDATE commercial_documents SET worker_id=${nullableUuid(input.workerId || input.worker_id)}, title=${title}, category=${cleanCommercialText(input.category, 300) || 'Compliance'},
        document_url=${normaliseCommercialUrl(input.documentUrl || input.document_url)}, expiry_date=${nullableDate(input.expiryDate || input.expiry_date)}, notes=${cleanCommercialText(input.notes, 12000)},
        visible_to_employer=${input.visibleToEmployer !== false}, updated_at=NOW()
      WHERE id=${id} AND commercial_client_id=${commercialClientId}`;
  } else {
    const rows = await database.sql`
      INSERT INTO commercial_documents (commercial_client_id, worker_id, title, category, document_url, expiry_date, notes, visible_to_employer, created_by)
      VALUES (${commercialClientId}, ${nullableUuid(input.workerId || input.worker_id)}, ${title}, ${cleanCommercialText(input.category, 300) || 'Compliance'},
        ${normaliseCommercialUrl(input.documentUrl || input.document_url)}, ${nullableDate(input.expiryDate || input.expiry_date)}, ${cleanCommercialText(input.notes, 12000)}, ${input.visibleToEmployer !== false}, ${actor}) RETURNING id`;
    savedId = rows[0]?.id;
  }
  await recordCommercialAudit(commercialClientId, 'document', savedId, id ? 'updated' : 'created', actor, actorType, `${id ? 'Updated' : 'Added'} document ${title}.`, {});
  return readCommercialClientById(commercialClientId, database);
}

async function deleteCommercialDocument(commercialClientId, documentId, authUser = null, actorType = 'CRM adviser') {
  if (!isUuid(commercialClientId) || !isUuid(documentId)) throw new Error('Document was not found.');
  const database = db();
  const rows = await database.sql`SELECT title, blob_key FROM commercial_documents WHERE id=${documentId} AND commercial_client_id=${commercialClientId} LIMIT 1`;
  await database.sql`DELETE FROM commercial_documents WHERE id=${documentId} AND commercial_client_id=${commercialClientId}`;
  if (rows[0]?.blob_key) {
    try { await getStore(COMMERCIAL_DOCUMENT_STORE).delete(rows[0].blob_key); } catch (error) { console.warn('Commercial document blob cleanup failed', error?.message || error); }
  }
  const actor = actorType === 'Employer portal' ? cleanCommercialText(authUser?.email || authUser?.name || 'Employer portal user', 300) : commercialActor(authUser);
  await recordCommercialAudit(commercialClientId, 'document', documentId, 'deleted', actor, actorType, `Removed document ${rows[0]?.title || ''}.`, {});
  return readCommercialClientById(commercialClientId, database);
}

async function ensureConsultationBookingSchema(database = db()) {
  await database.sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS consultation_types (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 15,
      price_nzd NUMERIC(10,2) NOT NULL DEFAULT 0,
      paid BOOLEAN NOT NULL DEFAULT FALSE,
      description TEXT,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INTEGER NOT NULL DEFAULT 100,
      buffer_minutes INTEGER NOT NULL DEFAULT 15,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS adviser_booking_availability (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      adviser_id UUID REFERENCES advisers(id) ON DELETE CASCADE,
      day_of_week INTEGER NOT NULL DEFAULT 1,
      start_time TEXT NOT NULL DEFAULT '09:00',
      end_time TEXT NOT NULL DEFAULT '17:00',
      consultation_type_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS adviser_booking_blocks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      adviser_id UUID REFERENCES advisers(id) ON DELETE CASCADE,
      block_date DATE NOT NULL,
      start_time TEXT,
      end_time TEXT,
      all_day BOOLEAN NOT NULL DEFAULT FALSE,
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS consultation_booking_links (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      token TEXT NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(18), 'hex'),
      intake_id UUID REFERENCES intake_enquiries(id) ON DELETE SET NULL,
      adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
      applicant_name TEXT,
      applicant_email TEXT,
      applicant_phone TEXT,
      allowed_type_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      expires_at TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'Active',
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS consultation_bookings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_link_id UUID REFERENCES consultation_booking_links(id) ON DELETE SET NULL,
      intake_id UUID REFERENCES intake_enquiries(id) ON DELETE SET NULL,
      adviser_id UUID REFERENCES advisers(id) ON DELETE SET NULL,
      consultation_type_id UUID REFERENCES consultation_types(id) ON DELETE SET NULL,
      booking_date DATE NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      applicant_name TEXT,
      applicant_email TEXT,
      applicant_phone TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'Confirmed',
      payment_status TEXT NOT NULL DEFAULT 'Not required',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_booking_availability_adviser_day ON adviser_booking_availability(adviser_id, day_of_week)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_booking_blocks_adviser_date ON adviser_booking_blocks(adviser_id, block_date)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_booking_links_token ON consultation_booking_links(token)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_consultation_bookings_adviser_date ON consultation_bookings(adviser_id, booking_date)`;
  const existingTypes = await database.sql`SELECT COUNT(*)::int AS count FROM consultation_types`;
  if (Number(existingTypes[0]?.count || 0) === 0) {
    for (const type of DEFAULT_CONSULTATION_TYPES) {
      await database.sql`
        INSERT INTO consultation_types (name, duration_minutes, price_nzd, paid, description, active, sort_order, buffer_minutes)
        VALUES (${type.name}, ${type.durationMinutes}, ${type.priceNzd}, ${type.paid}, ${type.description}, ${type.active}, ${type.sortOrder}, ${type.bufferMinutes})`;
    }
  }
}

async function readActiveIntakeDrafts(database = db()) {
  const rows = await database.sql`SELECT id, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, reminder_email_sent_at, reminder_email_sent_by, submitted_intake_id, created_at, updated_at FROM intake_drafts WHERE status = 'Draft' AND expires_at > NOW() ORDER BY updated_at DESC LIMIT 250`;
  return rows.map(mapIntakeDraftFromDb);
}

async function pruneExpiredIntakeDrafts(database = db()) {
  const rows = await database.sql`SELECT id, uploaded_files,submitted_intake_id FROM intake_drafts WHERE (status = 'Draft' AND expires_at <= NOW()) OR (status = 'Submitted' AND updated_at < NOW() - INTERVAL '30 days') ORDER BY updated_at ASC LIMIT 50`;
  if (!rows.length) return;
  const store = getStore({ name: 'intake-uploads', consistency: 'strong' });
  for (const row of rows) {
    // Submitted drafts may reference the same Blob keys now attached to the live intake
    // record, so only purge Blob files for genuinely abandoned/expired drafts.
    const statusRows = await database.sql`SELECT status FROM intake_drafts WHERE id=${row.id} LIMIT 1`;
    const status = statusRows[0]?.status || 'Draft';
    if (status === 'Draft' && !row.submitted_intake_id) {
      const uploads = row.uploaded_files && typeof row.uploaded_files === 'object' ? row.uploaded_files : {};
      for (const item of Object.values(uploads)) {
        if (!item?.blobKey) continue;
        try { await store.delete(item.blobKey); } catch (error) { console.warn('Unable to prune expired assessment draft upload', error?.message || error); }
      }
    }
    await database.sql`DELETE FROM intake_drafts WHERE id=${row.id}`;
  }
}

async function readIntakeEnquiries(database = db()) {
  const rows = await database.sql`SELECT id, status, assigned_adviser_id, applicant_first_name, applicant_last_name, email, phone, current_location, citizenship, date_of_birth, current_visa_type, current_visa_expiry, target_pathway, urgency, flags, raw_payload, adviser_assessment_notes, recommended_pathway, consultation_outcome, converted_client_id, created_at, updated_at FROM intake_enquiries ORDER BY created_at DESC`;
  return rows.map(mapIntakeEnquiryFromDb);
}

function normaliseIntakeRefreshCursor(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  // Do not accept a cursor materially in the future; a bad browser value should fall
  // back to a full refresh rather than suppressing legitimate submissions.
  if (parsed.getTime() > Date.now() + 5 * 60 * 1000) return '';
  return parsed.toISOString();
}

async function readIntakeEnquiryUpdates(since, database = db()) {
  const rows = await database.sql`
    SELECT id, status, assigned_adviser_id, applicant_first_name, applicant_last_name, email, phone,
           current_location, citizenship, date_of_birth, current_visa_type, current_visa_expiry,
           target_pathway, urgency, flags, raw_payload, adviser_assessment_notes, recommended_pathway,
           consultation_outcome, converted_client_id, created_at, updated_at
      FROM intake_enquiries
     WHERE updated_at > ${since}
     ORDER BY updated_at ASC`;
  return rows.map(mapIntakeEnquiryFromDb);
}


async function saveInstructionSet(input = {}, user = null) {
  const database = db();
  const id = isUuid(input.id) ? input.id : null;
  // Issued instructions are filed records: require a new draft for any revision.
  if (id) {
    const existingRows = await database.sql`SELECT status FROM instruction_sets WHERE id = ${id} LIMIT 1`;
    if (['Issued', 'Archived'].includes(existingRows[0]?.status)) {
      throw new Error('This instruction set is filed and cannot be overwritten. Duplicate it to create a revised draft.');
    }
  }
  const clientId = isUuid(input.clientId || input.client_id) ? (input.clientId || input.client_id) : null;
  const title = String(input.title || 'Untitled instruction set').trim() || 'Untitled instruction set';
  const packId = String(input.packId || input.pack_id || 'smc').trim() || 'smc';
  const status = ['Draft', 'Ready', 'Issued', 'Archived'].includes(String(input.status || 'Draft')) ? String(input.status || 'Draft') : 'Draft';
  const standaloneLabel = String(input.standaloneLabel || input.standalone_label || '').trim();
  const studioState = normaliseJsonObject(input.studioState || input.studio_state);
  const templateVersion = normaliseJsonObject(input.templateVersion || input.template_version);
  const actor = user?.email || user?.name || 'CRM user';
  const issuedAt = status === 'Issued' ? (input.issuedAt || input.issued_at || new Date().toISOString()) : null;
  let rows;
  if (id) {
    rows = await database.sql`
      UPDATE instruction_sets
      SET client_id = ${clientId}, title = ${title}, pack_id = ${packId}, status = ${status}, standalone_label = ${standaloneLabel || null},
          studio_state = ${JSON.stringify(studioState)}::jsonb, template_version = ${JSON.stringify(templateVersion)}::jsonb,
          updated_by = ${actor}, updated_at = NOW(), issued_at = ${issuedAt}
      WHERE id = ${id}
      RETURNING id, client_id, title, pack_id, status, standalone_label, studio_state, template_version, created_by, updated_by, created_at, updated_at, issued_at
    `;
  } else {
    rows = await database.sql`
      INSERT INTO instruction_sets (client_id, title, pack_id, status, standalone_label, studio_state, template_version, created_by, updated_by, issued_at)
      VALUES (${clientId}, ${title}, ${packId}, ${status}, ${standaloneLabel || null}, ${JSON.stringify(studioState)}::jsonb, ${JSON.stringify(templateVersion)}::jsonb, ${actor}, ${actor}, ${issuedAt})
      RETURNING id, client_id, title, pack_id, status, standalone_label, studio_state, template_version, created_by, updated_by, created_at, updated_at, issued_at
    `;
  }
  if (!rows[0]) throw new Error('Instruction set could not be saved.');
  return mapInstructionSetFromDb(rows[0]);
}

async function deleteInstructionSet(instructionSetId) {
  if (!isUuid(instructionSetId)) throw new Error('A valid instruction set is required.');
  const database = db();
  const rows = await database.sql`SELECT status FROM instruction_sets WHERE id = ${instructionSetId} LIMIT 1`;
  if (['Issued', 'Archived'].includes(rows[0]?.status)) throw new Error('Filed instructions are retained. Create a revised draft rather than deleting the issued record.');
  await database.sql`DELETE FROM instruction_sets WHERE id = ${instructionSetId}`;
}

async function saveInstructionTemplateLibrary(library = {}, versionEvent = null, user = null) {
  const database = db();
  const actor = user?.email || user?.name || 'CRM administrator';
  const safeLibrary = normaliseJsonObject(library);
  await database.sql`
    INSERT INTO instruction_template_library (id, library_json, updated_by, updated_at)
    VALUES ('master', ${JSON.stringify(safeLibrary)}::jsonb, ${actor}, NOW())
    ON CONFLICT (id) DO UPDATE SET library_json = EXCLUDED.library_json, updated_by = EXCLUDED.updated_by, updated_at = NOW()
  `;
  if (versionEvent && versionEvent.packId && versionEvent.versionLabel && versionEvent.snapshot) {
    await database.sql`
      INSERT INTO instruction_template_versions (pack_id, version_label, change_note, snapshot, created_by)
      VALUES (${String(versionEvent.packId)}, ${String(versionEvent.versionLabel)}, ${String(versionEvent.changeNote || '')}, ${JSON.stringify(normaliseJsonObject(versionEvent.snapshot))}::jsonb, ${actor})
    `;
  }
  const [libraryRows, versions] = await Promise.all([
    database.sql`SELECT library_json FROM instruction_template_library WHERE id = 'master' LIMIT 1`,
    database.sql`SELECT id, pack_id, version_label, change_note, snapshot, created_by, created_at FROM instruction_template_versions ORDER BY created_at DESC LIMIT 200`,
  ]);
  return { library: libraryRows[0]?.library_json || {}, versions: versions.map(mapInstructionTemplateVersionFromDb) };
}

function mapInstructionSetFromDb(row = {}) {
  return {
    id: row.id || '',
    clientId: row.client_id || '',
    title: row.title || '',
    packId: row.pack_id || 'smc',
    status: row.status || 'Draft',
    standaloneLabel: row.standalone_label || '',
    studioState: row.studio_state || {},
    templateVersion: row.template_version || {},
    createdBy: row.created_by || '',
    updatedBy: row.updated_by || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
    issuedAt: row.issued_at || '',
  };
}

function mapInstructionTemplateVersionFromDb(row = {}) {
  return {
    id: row.id || '', packId: row.pack_id || '', versionLabel: row.version_label || '', changeNote: row.change_note || '',
    snapshot: row.snapshot || {}, createdBy: row.created_by || '', createdAt: row.created_at || '',
  };
}


async function saveAgreementSet(input = {}, user = null) {
  const database = db();
  const id = isUuid(input.id) ? input.id : null;
  let previouslyIssued=false;
  if (id) {
    const existingRows = await database.sql`SELECT status, manual_status, issued_at, accepted_at FROM agreement_sets WHERE id = ${id} LIMIT 1`;
    previouslyIssued=Boolean(existingRows[0]?.issued_at||existingRows[0]?.accepted_at||['Sent','Viewed','Partially signed','Accepted','Completed externally'].includes(existingRows[0]?.status));
    if (['Accepted', 'Completed externally', 'Cancelled', 'Superseded'].includes(existingRows[0]?.status) || (existingRows[0]?.status === 'Partially signed' && existingRows[0]?.manual_status)) {
      const acceptedAgreement = await readAgreementSetWithSignatories(id, database);
      if (!acceptedAgreement) throw new Error('Agreement not found.');
      return acceptedAgreement;
    }
  }
  const clientId = isUuid(input.clientId || input.client_id) ? (input.clientId || input.client_id) : null;
  const intakeId = isUuid(input.intakeId || input.intake_id) ? (input.intakeId || input.intake_id) : null;
  const adviserId = isUuid(input.adviserId || input.adviser_id) ? (input.adviserId || input.adviser_id) : null;
  const title = String(input.title || 'Untitled engagement agreement').trim() || 'Untitled engagement agreement';
  const appType = String(input.appType || input.app_type || 'other').trim() || 'other';
  const allowedStatuses = ['Draft', 'Ready', 'Sent', 'Viewed', 'Partially signed', 'Accepted', 'Declined', 'Superseded', 'Cancelled', 'Archived'];
  const requestedStatus = String(input.status || 'Draft');
  const status = allowedStatuses.includes(requestedStatus) && !['Accepted','Superseded','Cancelled'].includes(requestedStatus) ? requestedStatus : 'Draft';
  const standaloneLabel = String(input.standaloneLabel || input.standalone_label || '').trim();
  const recipientEmail = String(input.recipientEmail || input.recipient_email || '').trim();
  const rawState=normaliseJsonObject(input.studioState || input.studio_state);
  const team=await database.sql`SELECT id, name, licence, active FROM advisers ORDER BY name ASC`;
  const studioState=previouslyIssued?rawState:agreementDraftState.forStorage(rawState,status,team,agreementAdviserContent.upgradeDraft);
  const templateVersion = normaliseJsonObject(input.templateVersion || input.template_version);
  const actor = user?.email || user?.name || 'CRM user';
  let rows;
  if (id) {
    rows = await database.sql`
      UPDATE agreement_sets
         SET client_id = ${clientId}, intake_id = ${intakeId}, adviser_id = ${adviserId}, title = ${title}, app_type = ${appType}, status = ${status},
             standalone_label = ${standaloneLabel || null}, recipient_email = ${recipientEmail || null},
             studio_state = ${JSON.stringify(studioState)}::jsonb, template_version = ${JSON.stringify(templateVersion)}::jsonb,
             updated_by = ${actor}, updated_at = NOW()
       WHERE id = ${id}
       RETURNING id, client_id, intake_id, adviser_id, title, app_type, status, standalone_label, recipient_email, studio_state, template_version,
                 created_by, updated_by, created_at, updated_at, issued_at, accepted_at, accepted_by, manual_status`;
  } else {
    rows = await database.sql`
      INSERT INTO agreement_sets (client_id, intake_id, adviser_id, title, app_type, status, standalone_label, recipient_email, studio_state, template_version, created_by, updated_by)
      VALUES (${clientId}, ${intakeId}, ${adviserId}, ${title}, ${appType}, ${status}, ${standaloneLabel || null}, ${recipientEmail || null},
              ${JSON.stringify(studioState)}::jsonb, ${JSON.stringify(templateVersion)}::jsonb, ${actor}, ${actor})
      RETURNING id, client_id, intake_id, adviser_id, title, app_type, status, standalone_label, recipient_email, studio_state, template_version,
                created_by, updated_by, created_at, updated_at, issued_at, accepted_at, accepted_by, manual_status`;
  }
  if (!rows[0]) throw new Error('Agreement could not be saved.');
  return mapAgreementSetFromDb(rows[0]);
}

// Administrative completion never fabricates an electronic acceptance.
async function changeAgreementStatus(input = {}, user = null) {
  const id = String(input.agreementSetId || '');
  if (!isUuid(id)) throw new Error('Choose an agreement.');
  const allowed = ['Draft', 'Ready', 'Partially signed', 'Completed externally', 'Cancelled', 'Superseded'];
  const status = String(input.status || '');
  if (!allowed.includes(status)) throw new Error('Choose a permitted administrative status.');
  const note = String(input.note || '').trim().slice(0, 2000);
  const signerName = String(input.signerName || '').trim().slice(0, 200);
  const signedDate = String(input.signedDate || '').trim();
  if (signedDate && !/^\d{4}-\d{2}-\d{2}$/.test(signedDate)) throw new Error('Invalid signing date.');
  if (['Partially signed','Completed externally','Cancelled','Superseded'].includes(status) && !note) throw new Error('Record an explanatory note for this status.');
  const database = db();
  const priorRows = await database.sql`SELECT id, status FROM agreement_sets WHERE id = ${id} LIMIT 1`;
  const prior = priorRows[0];
  if (!prior) throw new Error('Agreement not found.');
  if (prior.status === 'Accepted') throw new Error('Electronically accepted agreements are immutable. Record subsequent changes through a replacement agreement.');
  const actor = String(user?.email || user?.name || 'CRM staff');
  const detail = { status, note, signerName, signedDate, method: 'administrative', recordedBy: actor, recordedAt: new Date().toISOString() };
  const rows = await database.sql`UPDATE agreement_sets SET status = ${status}, manual_status = ${JSON.stringify(detail)}::jsonb, updated_by = ${actor}, updated_at = NOW() WHERE id = ${id} AND status <> 'Accepted' RETURNING id, client_id, intake_id, adviser_id, title, app_type, status, standalone_label, recipient_email, studio_state, template_version, created_by, updated_by, created_at, updated_at, issued_at, accepted_at, accepted_by, manual_status`;
  if (!rows[0]) throw new Error('Agreement was changed concurrently. Refresh and try again.');
  await database.sql`INSERT INTO agreement_status_audit (agreement_id, previous_status, next_status, detail, changed_by) VALUES (${id}, ${String(prior.status)}, ${status}, ${JSON.stringify(detail)}::jsonb, ${actor})`;
  return mapAgreementSetFromDb(rows[0]);
}

async function deleteAgreementSet(agreementSetId) {
  if (!isUuid(agreementSetId)) throw new Error('A valid agreement is required.');
  const database = db();
  const rows = await database.sql`SELECT status, manual_status FROM agreement_sets WHERE id = ${agreementSetId} LIMIT 1`;
  if (['Accepted','Completed externally','Cancelled','Superseded'].includes(rows[0]?.status) || rows[0]?.manual_status) throw new Error('Agreements with a manual status history are retained. Archive or reclassify the agreement instead.');
  await database.sql`DELETE FROM agreement_sets WHERE id = ${agreementSetId}`;
}

async function saveAgreementTemplateLibrary(library = {}, versionEvent = null, user = null) {
  const database = db();
  const actor = user?.email || user?.name || 'CRM administrator';
  const safeLibrary = normaliseJsonObject(library);
  await database.sql`
    INSERT INTO agreement_template_library (id, library_json, updated_by, updated_at)
    VALUES ('master', ${JSON.stringify(safeLibrary)}::jsonb, ${actor}, NOW())
    ON CONFLICT (id) DO UPDATE SET library_json = EXCLUDED.library_json, updated_by = EXCLUDED.updated_by, updated_at = NOW()`;
  if (versionEvent && versionEvent.versionLabel && versionEvent.snapshot) {
    await database.sql`
      INSERT INTO agreement_template_versions (version_label, change_note, snapshot, created_by)
      VALUES (${String(versionEvent.versionLabel)}, ${String(versionEvent.changeNote || '')}, ${JSON.stringify(normaliseJsonObject(versionEvent.snapshot))}::jsonb, ${actor})`;
  }
  const [libraryRows, versions] = await Promise.all([
    database.sql`SELECT library_json FROM agreement_template_library WHERE id = 'master' LIMIT 1`,
    database.sql`SELECT id, version_label, change_note, snapshot, created_by, created_at FROM agreement_template_versions ORDER BY created_at DESC LIMIT 200`,
    readNotificationRecipientSettings(database),
  ]);
  return { library: libraryRows[0]?.library_json || {}, versions: versions.map(mapAgreementTemplateVersionFromDb) };
}


function stripAgreementEmailEnvelope(value = '') {
  let body = String(value || '').replace(/\r\n/g, '\n').trim();
  body = body.replace(/^Dear[^\n]*\n+/i, '').trim();
  body = body.replace(/\n{2,}(?:Kind regards|Best regards|Regards|Yours sincerely),?\s*(?:\n[^\n]+){0,4}\s*$/i, '').trim();
  return body;
}

function isLegacyAgreementIssueEmailBody(value = '') {
  const body = String(value || '');
  return /Please use the secure link below to review and accept (?:your )?(?:Turner Hopkins )?engagement agreement/i.test(body)
    && body.length < 700;
}

function isDefaultAgreementStudioEmailSubject(value = '') {
  return /^Your Turner Hopkins engagement agreement(?:\s*[-–—].*)?$/i.test(String(value || '').trim());
}

function isDefaultAgreementStudioEmailBody(value = '') {
  const body = String(value || '').trim();
  return /We have prepared your Turner Hopkins engagement agreement/i.test(body)
    || (/We have prepared your engagement agreement/i.test(body)
      && /professional and government fees/i.test(body)
      && /confirm your acceptance and sign online/i.test(body));
}


function agreementPlaceholderValue(value = '') {
  const text = String(value || '').trim();
  return !text || /confirm current|to be confirmed|\bTBC\b|X{2,}|\$X|amount not set/i.test(text);
}

function agreementComplianceProblems(studioState = {}) {
  const client = studioState?.client && typeof studioState.client === 'object' ? studioState.client : {};
  const compliance = studioState?.compliance && typeof studioState.compliance === 'object' ? studioState.compliance : {};
  const problems = [];
  if (!String(client.clientName || '').trim()) problems.push('Add the client or organisation name.');
  if (!String(client.adviserName || '').trim()) problems.push('Select the licensed immigration adviser.');
  if (!String(client.adviserLicence || '').trim()) problems.push('Add the adviser IAA licence number.');
  problems.push(...agreementAdviserContent.teamProblems(studioState));
  const licenceType = String(compliance.licenceType || '').trim();
  if (!licenceType) problems.push('Confirm the adviser licence type.');
  if (licenceType === 'Provisional' && (!String(compliance.supervisorName || '').trim() || !String(compliance.supervisorLicence || '').trim())) problems.push('Add the provisional adviser supervisor name and licence number.');
  if (licenceType === 'Limited' && !String(compliance.limitedScope || '').trim()) problems.push('Record the matters authorised by the limited licence.');
  const scope = Array.isArray(studioState.scope) ? studioState.scope : [];
  if (!scope.some((item) => item && item.enabled !== false && String(item.text || '').trim())) problems.push('Add at least one tailored service to the agreed scope.');
  const professionalFees = Array.isArray(studioState.professionalFees) ? studioState.professionalFees : [];
  if (!professionalFees.length) problems.push('Add the professional fee schedule.');
  professionalFees.forEach((item, index) => {
    if (!String(item?.description || '').trim() || !String(item?.trigger || '').trim() || agreementPlaceholderValue(item?.amount)) problems.push(`Complete professional fee stage ${index + 1}, including an actual fixed amount and payment milestone.`);
  });
  const governmentFees = Array.isArray(studioState.governmentFees) ? studioState.governmentFees : [];
  governmentFees.forEach((item, index) => {
    if (!String(item?.agency || '').trim() || !String(item?.application || '').trim() || agreementPlaceholderValue(item?.amount)) problems.push(`Confirm government/disbursement row ${index + 1}, including a current amount or reasonable estimate.`);
  });
  if (!String(client.likelyDisbursements || '').trim()) problems.push('Record likely third-party disbursements or confirm that none are presently identified.');
  if (!String(client.conflictDisclosure || '').trim()) problems.push('Complete the conflict / benefit disclosure.');
  if (!studioState.feeConfirmed) problems.push('Confirm fees and disbursements have been checked.');
  if (!studioState.clientChecked) problems.push('Confirm client, signatory and tailored scope details have been checked.');
  if (!compliance.licenceConfirmed) problems.push('Confirm the adviser licence details have been checked.');
  if (!compliance.professionalStandardsProvided) problems.push('Confirm the current IAA Professional Standards document has been provided and explained.');
  if (!compliance.complaintsProcedureProvided) problems.push('Confirm the internal complaints procedure has been provided.');
  if (!compliance.significantMattersExplained) problems.push('Confirm the significant terms of the agreement have been explained before acceptance.');
  return [...new Set(problems)];
}

const AGREEMENT_PROFESSIONAL_STANDARDS_URL = 'https://www.iaa.govt.nz/assets/documents/professional-standards-english.pdf';
const AGREEMENT_CODE_OF_CONDUCT_URL = 'https://www.iaa.govt.nz/for-advisers/code-of-conduct/';

function buildDefaultAgreementIssueEmailBody(agreement = {}, studioState = {}) {
  const matter = String(studioState?.template?.coverSubtitle || agreement?.title || 'your immigration matter').trim();
  return `We have prepared your engagement agreement for ${matter}. It sets out the services we will provide, the professional and government fees, the payment stages, and the terms on which we will act for you.

Before accepting the agreement, please also review the current New Zealand licensed immigration advisers Professional Standards: ${AGREEMENT_PROFESSIONAL_STANDARDS_URL}

The full Licensed Immigration Advisers Code of Conduct is available here: ${AGREEMENT_CODE_OF_CONDUCT_URL}

Please review the agreement carefully using the secure button below. When you are comfortable with the content, you can confirm your acceptance and sign online. The internal complaints procedure is included in the agreement.

If anything needs correcting, is unclear, or has not yet been explained to you, please reply to this email before accepting it.`;
}

async function issueAgreementSet(input = {}, issue = {}, user = null) {
  const database = db();
  // Inspect the existing immutable signing record before saving an issue draft.
  // Otherwise a refused reissue can accidentally reset Partially signed to Ready.
  if (isUuid(input.id)) {
    const existingAccepted = await database.sql`
      SELECT COUNT(*)::int AS total FROM agreement_signatories
       WHERE agreement_id = ${input.id} AND status = 'Accepted'`;
    if (Number(existingAccepted[0]?.total || 0) > 0) {
      throw new Error('At least one person has already signed this agreement. Do not reissue it. Create a new agreement or variation if changes are required.');
    }
  }
  let agreement = await saveAgreementSet({ ...input, status: input.status === 'Accepted' ? 'Accepted' : 'Ready' }, user);
  if (!isUuid(agreement.id)) throw new Error('Save the agreement before issuing it.');
  if (['Accepted','Completed externally','Cancelled','Superseded'].includes(agreement.status)) throw new Error('A completed or closed agreement cannot be reissued. Create a new agreement or variation.');
  // Reissuing a partially signed agreement would create duplicate required slots
  // and could make an existing acceptance appear to be replaced or incomplete.
  const priorAcceptances = await database.sql`
    SELECT COUNT(*)::int AS total FROM agreement_signatories
     WHERE agreement_id = ${agreement.id} AND status = 'Accepted'`;
  if (Number(priorAcceptances[0]?.total || 0) > 0) throw new Error('This agreement already has a recorded signature. Do not reissue it; prepare a new agreement or variation if details need changing.');
  const studioState = normaliseJsonObject(agreement.studioState);
  const complianceProblems = agreementComplianceProblems(studioState);
  if (complianceProblems.length) throw new Error(`Agreement compliance check: ${complianceProblems[0]}`);
  const signatories = Array.isArray(studioState.signatories) ? studioState.signatories.filter(item => item && item.required !== false) : [];
  if (!signatories.length && isValidEmailAddress(agreement.recipientEmail)) signatories.push({ name: studioState?.client?.clientName || agreement.standaloneLabel || 'Client', email: agreement.recipientEmail, role: 'Client', required: true });
  if (!signatories.length) throw new Error('Add at least one required signatory.');
  const invalidRequired = signatories.find(item => !String(item?.name || '').trim() || !isValidEmailAddress(String(item?.email || '').trim()));
  if (invalidRequired) throw new Error('Every required signatory must have a legal name and valid email address.');
  const normaliseSignatoryName = value => String(value || '').trim().toLowerCase();
  const principalName = normaliseSignatoryName(studioState?.client?.clientName);
  const partnerName = normaliseSignatoryName(studioState?.client?.partnerName);
  if (principalName && !signatories.some(item => normaliseSignatoryName(item.name) === principalName)) throw new Error('The principal client must remain a required signatory.');
  if (partnerName && !signatories.some(item => normaliseSignatoryName(item.name) === partnerName)) throw new Error('The partner / secondary applicant is recorded as a client in Client & matter. Current IAA guidance requires all clients, including secondary applicants, to accept the written agreement. Keep them as a required signatory, or remove them from Client & matter only if they are not a client to this engagement.');
  const seenNames = new Set();
  for (const item of signatories) {
    const key = normaliseSignatoryName(item.name);
    if (seenNames.has(key)) throw new Error('Each signatory must be a different named person. Review the signatory details.');
    seenNames.add(key);
  }
  const usable = signatories;
  const configStatus = getEmailConfigStatus();
  const config = configStatus.configured ? requireMicrosoftEmailConfig() : null;
  const graphToken = config ? await getMicrosoftGraphAccessToken(config) : '';
  const actor = user?.email || user?.name || 'CRM adviser';
  const adviserEmailCandidate = String(issue.adviserEmail || studioState?.client?.adviserEmail || '').trim();
  const adviserEmail = isValidEmailAddress(adviserEmailCandidate) ? adviserEmailCandidate : '';
  const baseUrl = String(process.env.URL || process.env.DEPLOY_URL || '').replace(/\/$/, '') || 'https://this-crm.netlify.app';
  const requestedSubject = String(issue.emailSubject || studioState.emailSubject || '').trim();
  const rawBody = String(issue.emailBody || studioState.emailBody || '').trim();
  const cleanedBody = stripAgreementEmailEnvelope(rawBody);
  const hasCustomSubject = Boolean(requestedSubject && !isDefaultAgreementStudioEmailSubject(requestedSubject));
  const hasCustomBody = Boolean(cleanedBody && !isLegacyAgreementIssueEmailBody(cleanedBody) && !isDefaultAgreementStudioEmailBody(cleanedBody));
  const agreementEmailTemplate = await getEmailTemplate('agreement_issue', database);
  const fallbackBody = buildDefaultAgreementIssueEmailBody(agreement, studioState);
  await database.sql`UPDATE agreement_signatories SET status = 'Superseded', updated_at = NOW() WHERE agreement_id = ${agreement.id} AND status <> 'Accepted'`;
  const signingLinks = [];
  for (const signatory of usable) {
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const link = `${baseUrl}/agreement.html?token=${rawToken}`;
    const name = String(signatory.name || '').trim();
    const email = String(signatory.email || '').trim();
    const role = String(signatory.role || 'Client').trim();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await database.sql`
      INSERT INTO agreement_signatories (agreement_id, name, email, role, required, token_hash, token_last_four, status, expires_at)
      VALUES (${agreement.id}, ${name || null}, ${email}, ${role}, ${signatory.required !== false}, ${tokenHash}, ${rawToken.slice(-4)}, 'Sent', ${expiresAt})`;
    const firstName = name ? name.split(/\s+/)[0] : 'client';
    const greeting = `Dear ${firstName},`;
    const expiryLabel = new Date(expiresAt).toLocaleDateString('en-NZ', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Pacific/Auckland' });
    const matter = String(studioState?.template?.coverSubtitle || agreement?.title || 'your immigration matter').trim();
    const context = {
      firstName,
      signatoryName: name || 'Client',
      agreementTitle: agreement.title || matter,
      matter,
      agreementLink: link,
      expiryDate: expiryLabel,
      adviserName: String(studioState?.client?.adviserName || '').trim(),
      adviserEmail,
    };
    let subject = hasCustomSubject
      ? requestedSubject
      : renderTemplateText(agreementEmailTemplate.subject || 'Your Turner Hopkins engagement agreement - {{agreementTitle}}', context).trim();
    let bodyText = '';
    let bodyHtml = '';
    if (hasCustomBody) {
      bodyText = [
        greeting,
        '',
        cleanedBody || fallbackBody,
        '',
        `Review and accept your agreement: ${link}`,
        '',
        `For security, this link will remain active until ${expiryLabel}.`,
        '',
        'If anything is incorrect or unclear, reply to this email before accepting the agreement.'
      ].join('\n');
      bodyHtml = `<div style="font-family:Arial,sans-serif;font-size:10pt;line-height:1.5;color:#1d2f2e;max-width:680px"><p>${escapeHtml(greeting)}</p>${textToHtml(cleanedBody || fallbackBody)}<p style="margin:22px 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#003736;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px">Review and accept agreement</a></p><div style="background:#f1faf7;border-left:4px solid #4ed7a0;padding:12px 14px;margin:18px 0"><strong style="color:#003736">What happens next</strong><br><span style="color:#405653">Open the agreement, check the services, fees and terms, then confirm your acceptance and sign online. The process should only take a few minutes.</span></div><p style="font-size:9pt;color:#52627a;margin-bottom:6px">For security, this link will remain active until ${escapeHtml(expiryLabel)}.</p><p style="font-size:9pt;color:#52627a;margin-top:0">If the button does not open, copy this secure link into your browser:<br><a href="${escapeHtml(link)}" style="color:#003736;word-break:break-all">${escapeHtml(link)}</a></p><p>If anything is incorrect or unclear, reply to this email before accepting the agreement.</p></div>`;
    } else {
      const renderedHtml = cleanHtmlForTemplate(renderTemplateText(agreementEmailTemplate.bodyHtml || '', context), 60000);
      bodyText = renderTemplateText(agreementEmailTemplate.bodyText || fallbackBody, context).trim() || fallbackBody;
      bodyHtml = renderedHtml ? editableTemplateBodyHtml(renderedHtml) : editableTemplateEmailHtml(bodyText);
    }
    const complianceText = [
      'IAA Professional Standards: ' + AGREEMENT_PROFESSIONAL_STANDARDS_URL,
      'Licensed Immigration Advisers Code of Conduct: ' + AGREEMENT_CODE_OF_CONDUCT_URL,
      'The Turner Hopkins internal complaints procedure is included in the agreement. If any significant term has not been explained to you, please contact your adviser before accepting.'
    ].join('\n');
    const complianceHtml = `<div style="background:#f6fbf9;border:1px solid #d9e9e3;border-radius:10px;padding:12px 14px;margin:18px 0;font-size:9pt;line-height:1.5;color:#405653"><strong style="color:#003736">Professional standards and complaints information</strong><br><a href="${escapeHtml(AGREEMENT_PROFESSIONAL_STANDARDS_URL)}" style="color:#003736">New Zealand licensed immigration advisers Professional Standards</a><br><a href="${escapeHtml(AGREEMENT_CODE_OF_CONDUCT_URL)}" style="color:#003736">Licensed Immigration Advisers Code of Conduct</a><br><span>The Turner Hopkins internal complaints procedure is included in the agreement. If any significant term has not been explained to you, contact your adviser before accepting.</span></div>`;
    if (!bodyText.includes(AGREEMENT_PROFESSIONAL_STANDARDS_URL)) bodyText = `${bodyText}\n\n${complianceText}`.trim();
    if (!bodyHtml.includes(AGREEMENT_PROFESSIONAL_STANDARDS_URL)) bodyHtml = `${bodyHtml}${complianceHtml}`;
    subject = subject || 'Your Turner Hopkins engagement agreement';
    const ccEmail = adviserEmail && adviserEmail.toLowerCase() !== email.toLowerCase() ? adviserEmail : '';
    const [emailLog] = await database.sql`
      INSERT INTO email_notifications (related_record_type, related_record_id, client_id, template_key, from_email, from_name, to_email, cc, subject, body_text, body_html, status, sent_by)
      VALUES ('agreement', ${agreement.id}, ${nullableUuid(agreement.clientId)}, 'agreement_issue', ${configStatus.fromEmail}, ${configStatus.fromName}, ${email}, ${ccEmail || null}, ${subject}, ${bodyText}, ${bodyHtml}, ${configStatus.configured ? 'Sending' : 'Draft'}, ${actor})
      RETURNING id`;
    if (config && graphToken) {
      try {
        const sendResult = await sendMicrosoftGraphEmail({ config, token: graphToken, toEmail: email, ccEmail, replyToEmail: adviserEmail, subject, bodyText, bodyHtml });
        await database.sql`UPDATE email_notifications SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW() WHERE id = ${emailLog.id}`;
      } catch (error) {
        await database.sql`UPDATE email_notifications SET status = 'Failed', failed_at = NOW(), failure_message = ${String(error?.message || error).slice(0, 1000)}, updated_at = NOW() WHERE id = ${emailLog.id}`;
      }
    }
    signingLinks.push({ name, email, role, link, expiresAt });
  }
  const rows = await database.sql`
    UPDATE agreement_sets
       SET status = 'Sent', issued_at = NOW(), updated_at = NOW(), updated_by = ${actor}
     WHERE id = ${agreement.id}
     RETURNING id, client_id, intake_id, adviser_id, title, app_type, status, standalone_label, recipient_email, studio_state, template_version,
               created_by, updated_by, created_at, updated_at, issued_at, accepted_at, accepted_by, manual_status`;
  agreement = mapAgreementSetFromDb(rows[0]);
  return { agreementSet: agreement, signingLinks, emailConfigured: configStatus.configured };
}

function mapAgreementSetFromDb(row = {}) {
  return {
    id: row.id || '', clientId: row.client_id || '', intakeId: row.intake_id || '', adviserId: row.adviser_id || '', title: row.title || '', appType: row.app_type || 'other',
    status: row.status || 'Draft', standaloneLabel: row.standalone_label || '', recipientEmail: row.recipient_email || '',
    studioState: row.studio_state || {}, templateVersion: row.template_version || {}, createdBy: row.created_by || '', updatedBy: row.updated_by || '',
    createdAt: row.created_at || '', updatedAt: row.updated_at || '', issuedAt: row.issued_at || '', acceptedAt: row.accepted_at || '', acceptedBy: row.accepted_by || '', manualStatus: row.manual_status || null,
  };
}

function mapAgreementSignatoryFromDb(row = {}) {
  return {
    id: row.id || '',
    agreementId: row.agreement_id || '',
    name: row.name || '',
    email: row.email || '',
    role: row.role || 'Client',
    required: row.required !== false,
    status: row.status || 'Sent',
    expiresAt: row.expires_at || '',
    viewedAt: row.viewed_at || '',
    acceptedAt: row.accepted_at || '',
    typedName: row.typed_name || '',
    signatureData: row.signature_data || '',
    declarations: row.declarations || {},
    ipAddress: row.ip_address || '',
    userAgent: row.user_agent || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

async function readAgreementSetWithSignatories(agreementSetId, database = db()) {
  if (!isUuid(agreementSetId)) throw new Error('A valid agreement is required.');
  const rows = await database.sql`
    SELECT id, client_id, intake_id, adviser_id, title, app_type, status, standalone_label, recipient_email, studio_state, template_version,
           created_by, updated_by, created_at, updated_at, issued_at, accepted_at, accepted_by, manual_status
      FROM agreement_sets
     WHERE id = ${agreementSetId}
     LIMIT 1`;
  if (!rows[0]) return null;
  const signatories = await database.sql`
    SELECT id, agreement_id, name, email, role, required, status, expires_at, viewed_at, accepted_at, typed_name, signature_data,
           declarations, ip_address, user_agent, created_at, updated_at
      FROM agreement_signatories
     WHERE agreement_id = ${agreementSetId}
     ORDER BY created_at ASC`;
  return { ...mapAgreementSetFromDb(rows[0]), signatories: signatories.map(mapAgreementSignatoryFromDb) };
}

function mapAgreementTemplateVersionFromDb(row = {}) {
  return { id: row.id || '', versionLabel: row.version_label || '', changeNote: row.change_note || '', snapshot: row.snapshot || {}, createdBy: row.created_by || '', createdAt: row.created_at || '' };
}

function normaliseJsonObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value;
}


async function cachedReference(key, loader) {
  const cached = await readCacheJson(CRM_REFERENCE_STORE, key, { silent: true });
  if (cached !== null && cached !== undefined) return cached;
  const value = await loader();
  await writeCacheJson(CRM_REFERENCE_STORE, key, value, { silent: true });
  return value;
}

async function readCachedCrmReferences(database = db()) {
  // Adviser profiles are deliberately read directly from Postgres. The list is tiny,
  // and profile fields such as the IAA licence number must never be hidden behind a
  // stale runtime cache after an administrator saves a change.
  const adviserRows = await database.sql`SELECT id, name, role, email, login_email, access_role, profile_photo_url, availability_status, phone, licence, active, preferences FROM advisers ORDER BY name ASC`;
  const advisers = adviserRows.map(mapAdviserFromDb);
  const [emailTemplates, instructionTemplateLibrary, agreementTemplateLibrary, consultationTypes] = await Promise.all([
    cachedReference(CRM_EMAIL_TEMPLATE_CACHE_KEY, async () => getEmailTemplates(database)),
    cachedReference(CRM_INSTRUCTION_LIBRARY_CACHE_KEY, async () => {
      const rows = await database.sql`SELECT library_json FROM instruction_template_library WHERE id = 'master' LIMIT 1`;
      return rows[0]?.library_json || {};
    }),
    cachedReference(CRM_AGREEMENT_LIBRARY_CACHE_KEY, async () => {
      const rows = await database.sql`SELECT library_json FROM agreement_template_library WHERE id = 'master' LIMIT 1`;
      return rows[0]?.library_json || {};
    }),
    cachedReference(CRM_CONSULTATION_TYPE_CACHE_KEY, async () => {
      const rows = await database.sql`SELECT id, name, duration_minutes, price_nzd, paid, description, active, sort_order, buffer_minutes, created_at, updated_at FROM consultation_types ORDER BY sort_order ASC, name ASC`;
      return rows.map(mapConsultationTypeFromDb);
    }),
  ]);
  return { advisers, emailTemplates, instructionTemplateLibrary, agreementTemplateLibrary, consultationTypes };
}

async function invalidateCrmReference(key) {
  await deleteCacheKey(CRM_REFERENCE_STORE, key, { silent: true });
}

async function invalidateAllCrmReferences() {
  await Promise.all([
    CRM_ADVISER_CACHE_KEY, CRM_EMAIL_TEMPLATE_CACHE_KEY, CRM_INSTRUCTION_LIBRARY_CACHE_KEY,
    CRM_AGREEMENT_LIBRARY_CACHE_KEY, CRM_CONSULTATION_TYPE_CACHE_KEY,
  ].map((key) => invalidateCrmReference(key)));
}

async function readCrmData() {
  const database = db();
  await pruneOldEmailNotifications(database);
  await pruneExpiredIntakeDrafts(database);
  const referencePromise = readCachedCrmReferences(database);
  const [clients, stages, deadlines, billing, personalTasks, calendarEntries, libraryEntries, portalMessages, portalDocuments, intakeEnquiries, intakeDrafts, seminars, seminarRegistrations, feedbackSubmissions, emailLogs, bookingAvailability, bookingBlocks, bookingLinks, consultationBookings, instructionSets, instructionTemplateVersions, agreementSets, agreementTemplateVersions, notificationRecipientSettings] = await Promise.all([
    database.sql`SELECT id, first_name, last_name, email, phone, nationality, date_of_birth, location, sharepoint_folder_url, one_law_client_number, matter_name, case_strategy, case_type, primary_adviser_id, backup_adviser_id, priority, client_status, next_action, next_action_due, next_action_log, matter_status, matter_review_date, matter_activity, portal_enabled, portal_email, portal_status_update, portal_next_step, portal_visible_document_ids, portal_visible_deadline_ids, portal_visible_appointment_ids, portal_visible_billing_ids, portal_resource_settings, portal_access_code_hash, portal_last_published_at, portal_last_accessed_at, notes, family_members, document_checklist FROM clients ORDER BY updated_at DESC`,
    database.sql`SELECT id, client_id, stage_key, stage_label, mandatory, applied, completed, completed_date, sort_order FROM client_stages ORDER BY sort_order ASC`,
    database.sql`SELECT id, client_id, deadline_type, deadline_date, note, action_status, review_date FROM client_deadlines ORDER BY deadline_date ASC NULLS LAST`,
    database.sql`SELECT id, client_id, milestone, due_date, amount, status, invoice_no, billing_trigger_type, billing_stage_key FROM billing_milestones ORDER BY due_date ASC NULLS LAST`,
    database.sql`SELECT id, adviser_id, assigned_by_id, delegated, client_id, title, due_date, status, note FROM personal_tasks ORDER BY due_date ASC NULLS LAST, created_at DESC`,
    database.sql`SELECT id, client_id, adviser_id, title, appointment_type, appointment_date, start_time, end_time, location, notes, status FROM calendar_entries ORDER BY appointment_date ASC, start_time ASC NULLS LAST, created_at DESC`,
    database.sql`SELECT id, entry_type, reference_code, title, category, status, official_url, version_label, acceptable_until, related_case_types, related_document_items, internal_summary, adviser_notes, last_reviewed, next_review_due, reviewed_by FROM library_entries ORDER BY entry_type ASC, title ASC`,
    database.sql`SELECT id, client_id, portal_email, message_type, title, message, status, created_at FROM client_portal_messages ORDER BY created_at DESC`,
    database.sql`SELECT id, client_id, title, category, description, file_name, file_type, file_size, blob_key, visible_to_client, uploaded_by, uploaded_at FROM client_portal_documents ORDER BY uploaded_at DESC`,
    database.sql`SELECT id, status, assigned_adviser_id, applicant_first_name, applicant_last_name, email, phone, current_location, citizenship, date_of_birth, current_visa_type, current_visa_expiry, target_pathway, urgency, flags, raw_payload, adviser_assessment_notes, recommended_pathway, consultation_outcome, converted_client_id, created_at, updated_at FROM intake_enquiries ORDER BY created_at DESC`,
    database.sql`SELECT id, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, reminder_email_sent_at, reminder_email_sent_by, submitted_intake_id, created_at, updated_at FROM intake_drafts WHERE status = 'Draft' AND expires_at > NOW() ORDER BY updated_at DESC LIMIT 250`,
    database.sql`SELECT id, title, seminar_date, seminar_time, timezone, presenter_name, presenter_email, presenter_booking_url, zoom_link, zoom_password, status, registration_open, internal_notes, created_at, updated_at FROM seminars ORDER BY seminar_date DESC NULLS LAST, created_at DESC`,
    database.sql`SELECT id, seminar_id, status, full_name, date_of_birth, citizenship_country, residence_country, timezone, email, partnership_status, highest_qualification, current_occupation, work_history, health_character_issues, english_ability, raw_payload, reviewed_by, approved_at, declined_at, created_at, updated_at FROM seminar_registrations ORDER BY created_at DESC`,
    database.sql`SELECT id, status, first_name, last_name, email, phone, adviser_name, application_type, overall_rating, recommendation_rating, service_strengths, improvement_suggestions, permission_to_contact, permission_to_use_feedback, raw_payload, reviewed_by, created_at, updated_at FROM feedback_submissions ORDER BY created_at DESC`,
    database.sql`SELECT id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at FROM email_notifications WHERE created_at >= NOW() - INTERVAL '60 days' ORDER BY created_at DESC LIMIT 200`,
    database.sql`SELECT id, adviser_id, day_of_week, start_time, end_time, consultation_type_ids, active, created_at, updated_at FROM adviser_booking_availability ORDER BY adviser_id ASC, day_of_week ASC, start_time ASC`,
    database.sql`SELECT id, adviser_id, block_date, start_time, end_time, all_day, reason, created_at, updated_at FROM adviser_booking_blocks ORDER BY block_date DESC, start_time ASC`,
    database.sql`SELECT id, token, intake_id, adviser_id, applicant_name, applicant_email, applicant_phone, allowed_type_ids, expires_at, status, notes, created_at, updated_at FROM consultation_booking_links ORDER BY created_at DESC`,
    database.sql`SELECT id, booking_link_id, intake_id, adviser_id, consultation_type_id, booking_date, start_time, end_time, applicant_name, applicant_email, applicant_phone, notes, status, payment_status, created_at, updated_at FROM consultation_bookings ORDER BY booking_date DESC, start_time DESC`,
    database.sql`SELECT id, client_id, title, pack_id, status, standalone_label, studio_state, template_version, created_by, updated_by, created_at, updated_at, issued_at FROM instruction_sets ORDER BY updated_at DESC`,
    database.sql`SELECT id, pack_id, version_label, change_note, snapshot, created_by, created_at FROM instruction_template_versions ORDER BY created_at DESC LIMIT 200`,
    database.sql`SELECT id, client_id, intake_id, adviser_id, title, app_type, status, standalone_label, recipient_email, studio_state, template_version, created_by, updated_by, created_at, updated_at, issued_at, accepted_at, accepted_by, manual_status FROM agreement_sets ORDER BY updated_at DESC`,
    database.sql`SELECT id, version_label, change_note, snapshot, created_by, created_at FROM agreement_template_versions ORDER BY created_at DESC LIMIT 200`,
    readNotificationRecipientSettings(database),
  ]);
  const references = await referencePromise;
  const commercialClients = await readCommercialClients(database);
  const employerQueue = await readEmployerQueue(database, mapEmployerAccreditationQuestionnaire);

  return {
    ...employerQueue,
    advisers: references.advisers,
    clients: clients.map((client) => mapClientFromDb(client, stages, deadlines, billing, portalMessages, portalDocuments)),
    commercialClients,
    personalTasks: personalTasks.map(mapPersonalTaskFromDb),
    calendarEntries: calendarEntries.map(mapCalendarEntryFromDb),
    libraryEntries: libraryEntries.map(mapLibraryEntryFromDb),
    instructionSets: instructionSets.map(mapInstructionSetFromDb),
    instructionTemplateLibrary: references.instructionTemplateLibrary,
    instructionTemplateVersions: instructionTemplateVersions.map(mapInstructionTemplateVersionFromDb),
    agreementSets: Array.isArray(agreementSets) ? agreementSets.map(mapAgreementSetFromDb) : [],
    agreementTemplateLibrary: references.agreementTemplateLibrary,
    agreementTemplateVersions: Array.isArray(agreementTemplateVersions) ? agreementTemplateVersions.map(mapAgreementTemplateVersionFromDb) : [],
    intakeEnquiries: intakeEnquiries.map(mapIntakeEnquiryFromDb),
    intakeDrafts: intakeDrafts.map(mapIntakeDraftFromDb),
    intakeStatuses: INTAKE_STATUSES,
    seminars: seminars.map(mapSeminarFromDb),
    seminarRegistrations: seminarRegistrations.map(mapSeminarRegistrationFromDb),
    feedbackSubmissions: feedbackSubmissions.map(mapFeedbackSubmissionFromDb),
    emailLogs: emailLogs.map(mapEmailLogFromDb),
    emailTemplates: references.emailTemplates,
    notificationRecipientSettings,
    consultationTypes: references.consultationTypes,
    bookingAvailability: bookingAvailability.map(mapBookingAvailabilityFromDb),
    bookingBlocks: bookingBlocks.map(mapBookingBlockFromDb),
    bookingLinks: bookingLinks.map(mapBookingLinkFromDb),
    consultationBookings: consultationBookings.map(mapConsultationBookingFromDb),
    emailConfig: getEmailConfigStatus(),
    caseTypes: CASE_TYPES,
    deadlineTypes: DEADLINE_TYPES,
    stageTemplates: STAGE_TEMPLATES,
  };
}

async function readSingleClient(clientId) {
  const database = db();
  const [clients, stages, deadlines, billing, portalMessages, portalDocuments] = await Promise.all([
    database.sql`SELECT id, first_name, last_name, email, phone, nationality, date_of_birth, location, sharepoint_folder_url, one_law_client_number, matter_name, case_strategy, case_type, primary_adviser_id, backup_adviser_id, priority, client_status, next_action, next_action_due, next_action_log, matter_status, matter_review_date, matter_activity, portal_enabled, portal_email, portal_status_update, portal_next_step, portal_visible_document_ids, portal_visible_deadline_ids, portal_visible_appointment_ids, portal_visible_billing_ids, portal_resource_settings, portal_access_code_hash, portal_last_published_at, portal_last_accessed_at, notes, family_members, document_checklist FROM clients WHERE id = ${clientId} LIMIT 1`,
    database.sql`SELECT id, client_id, stage_key, stage_label, mandatory, applied, completed, completed_date, sort_order FROM client_stages WHERE client_id = ${clientId} ORDER BY sort_order ASC`,
    database.sql`SELECT id, client_id, deadline_type, deadline_date, note, action_status, review_date FROM client_deadlines WHERE client_id = ${clientId} ORDER BY deadline_date ASC NULLS LAST`,
    database.sql`SELECT id, client_id, milestone, due_date, amount, status, invoice_no, billing_trigger_type, billing_stage_key FROM billing_milestones WHERE client_id = ${clientId} ORDER BY due_date ASC NULLS LAST`,
    database.sql`SELECT id, client_id, portal_email, message_type, title, message, status, created_at FROM client_portal_messages WHERE client_id = ${clientId} ORDER BY created_at DESC`,
    database.sql`SELECT id, client_id, title, category, description, file_name, file_type, file_size, blob_key, visible_to_client, uploaded_by, uploaded_at FROM client_portal_documents WHERE client_id = ${clientId} ORDER BY uploaded_at DESC`,
  ]);
  if (!clients[0]) throw new Error('Saved client could not be reloaded.');
  return mapClientFromDb(clients[0], stages, deadlines, billing, portalMessages, portalDocuments);
}

function mapAdviserFromDb(row) {
  return {
    id: row.id,
    name: row.name || '',
    role: row.role || '',
    email: row.email || '',
    loginEmail: row.login_email || '',
    accessRole: normaliseCrmAccessRole(row.access_role),
    profilePhotoUrl: row.profile_photo_url || '',
    phone: row.phone || '',
    availability: row.availability_status || row.availability || 'Available',
    licence: row.licence || '',
    active: Boolean(row.active),
    preferences: normaliseJsonObject(row.preferences),
  };
}


function mapConsultationTypeFromDb(row = {}) {
  return {
    id: row.id || '',
    name: row.name || '',
    durationMinutes: Number(row.duration_minutes || 15),
    priceNzd: Number(row.price_nzd || 0),
    paid: Boolean(row.paid),
    description: row.description || '',
    active: row.active !== false,
    sortOrder: Number(row.sort_order || 100),
    bufferMinutes: Number(row.buffer_minutes || 0),
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapBookingAvailabilityFromDb(row = {}) {
  return {
    id: row.id || '',
    adviserId: row.adviser_id || '',
    dayOfWeek: Number(row.day_of_week || 1),
    startTime: row.start_time || '09:00',
    endTime: row.end_time || '17:00',
    consultationTypeIds: Array.isArray(row.consultation_type_ids) ? row.consultation_type_ids : [],
    active: row.active !== false,
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapBookingBlockFromDb(row = {}) {
  return {
    id: row.id || '',
    adviserId: row.adviser_id || '',
    blockDate: toDateOnly(row.block_date),
    startTime: row.start_time || '',
    endTime: row.end_time || '',
    allDay: Boolean(row.all_day),
    reason: row.reason || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapBookingLinkFromDb(row = {}) {
  return {
    id: row.id || '',
    token: row.token || '',
    intakeId: row.intake_id || '',
    adviserId: row.adviser_id || '',
    applicantName: row.applicant_name || '',
    applicantEmail: row.applicant_email || '',
    applicantPhone: row.applicant_phone || '',
    allowedTypeIds: Array.isArray(row.allowed_type_ids) ? row.allowed_type_ids : [],
    expiresAt: row.expires_at || '',
    status: row.status || 'Active',
    notes: row.notes || '',
    bookingUrl: buildBookingUrl(row.token || ''),
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function mapConsultationBookingFromDb(row = {}) {
  return {
    id: row.id || '',
    bookingLinkId: row.booking_link_id || '',
    intakeId: row.intake_id || '',
    adviserId: row.adviser_id || '',
    consultationTypeId: row.consultation_type_id || '',
    bookingDate: toDateOnly(row.booking_date),
    startTime: row.start_time || '',
    endTime: row.end_time || '',
    applicantName: row.applicant_name || '',
    applicantEmail: row.applicant_email || '',
    applicantPhone: row.applicant_phone || '',
    notes: row.notes || '',
    status: row.status || 'Confirmed',
    paymentStatus: row.payment_status || 'Not required',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function buildBookingUrl(token = '') {
  const baseUrl = String(process.env.THIS_CRM_BASE_URL || process.env.URL || process.env.DEPLOY_URL || 'https://thisvisacrm.netlify.app').replace(/\/$/, '') || 'https://thisvisacrm.netlify.app';
  return token ? `${baseUrl}/book?token=${encodeURIComponent(token)}` : '';
}


function normaliseFeedbackStatus(value = '') {
  const status = String(value || '').trim();
  return ['New', 'Reviewed', 'Follow up', 'Closed'].includes(status) ? status : 'New';
}

function mapFeedbackSubmissionFromDb(row = {}) {
  return {
    id: row.id || '',
    status: normaliseFeedbackStatus(row.status),
    firstName: row.first_name || '',
    lastName: row.last_name || '',
    email: row.email || '',
    phone: row.phone || '',
    adviserName: row.adviser_name || '',
    applicationType: row.application_type || '',
    overallRating: row.overall_rating || '',
    recommendationRating: row.recommendation_rating || '',
    serviceStrengths: row.service_strengths || '',
    improvementSuggestions: row.improvement_suggestions || '',
    permissionToContact: row.permission_to_contact || '',
    permissionToUseFeedback: row.permission_to_use_feedback || 'No',
    rawPayload: parseJsonObject(row.raw_payload),
    reviewedBy: row.reviewed_by || '',
    createdAt: toDateTimeLabel(row.created_at),
    updatedAt: toDateTimeLabel(row.updated_at),
  };
}

function mapEmailLogFromDb(row) {
  return {
    id: row.id,
    templateKey: row.template_key || 'test',
    fromEmail: row.from_email || '',
    fromName: row.from_name || '',
    toEmail: row.to_email || '',
    cc: row.cc || '',
    bcc: row.bcc || '',
    subject: row.subject || '',
    bodyText: row.body_text || '',
    bodyHtml: row.body_html || '',
    status: row.status || '',
    sentBy: row.sent_by || '',
    sentAt: row.sent_at || '',
    failedAt: row.failed_at || '',
    failureMessage: row.failure_message || '',
    createdAt: row.created_at || '',
  };
}

function mapEmailTemplateFromDb(row = {}) {
  const templateKey = row.template_key || row.templateKey || row.key || '';
  const fallback = getDefaultEmailTemplate(templateKey);
  const placeholders = Array.isArray(row.placeholders) ? row.placeholders : fallback?.placeholders || [];
  const rowBodyHtml = row.body_html || row.bodyHtml || '';
  const fallbackBodyHtml = fallback?.bodyHtml || '';
  return {
    key: templateKey || fallback?.key || '',
    name: row.name || fallback?.name || emailTemplateTitle(templateKey),
    description: row.description || fallback?.description || '',
    subject: row.subject || fallback?.subject || '',
    bodyText: row.body_text || row.bodyText || fallback?.bodyText || '',
    bodyHtml: hasMeaningfulTemplateHtml(rowBodyHtml) ? rowBodyHtml : (hasMeaningfulTemplateHtml(fallbackBodyHtml) ? fallbackBodyHtml : ''),
    placeholders,
    updatedAt: row.updated_at || row.updatedAt || '',
    updatedBy: row.updated_by || row.updatedBy || '',
  };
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

function getDefaultEmailTemplate(key = '') {
  return DEFAULT_EMAIL_TEMPLATES.find((template) => template.key === key) || null;
}

function emailTemplateTitle(key = '') {
  return String(key || 'Email template').replace(/_/g, ' ').replace(/^./, (char) => char.toUpperCase());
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
  await database.sql`CREATE INDEX IF NOT EXISTS idx_email_templates_name ON email_templates(name)`;
  for (const template of DEFAULT_EMAIL_TEMPLATES) {
    await database.sql`
      INSERT INTO email_templates (template_key, name, description, subject, body_text, body_html, placeholders, updated_by)
      VALUES (${template.key}, ${template.name}, ${template.description}, ${template.subject}, ${template.bodyText}, ${template.bodyHtml || null}, CAST(${JSON.stringify(template.placeholders || [])} AS jsonb), 'System default')
      ON CONFLICT (template_key) DO NOTHING`;
  }
}

async function getEmailTemplates(database = db()) {
  await ensureEmailTemplateSchema(database);
  const rows = await database.sql`SELECT template_key, name, description, subject, body_text, body_html, placeholders, updated_at, updated_by FROM email_templates ORDER BY name ASC`;
  const existing = new Map(rows.map((row) => [row.template_key, mapEmailTemplateFromDb(row)]));
  return DEFAULT_EMAIL_TEMPLATES.map((template) => existing.get(template.key) || mapEmailTemplateFromDb({ template_key: template.key }));
}

async function getEmailTemplate(templateKey = '', database = db()) {
  await ensureEmailTemplateSchema(database);
  const key = String(templateKey || '').trim();
  const rows = await database.sql`SELECT template_key, name, description, subject, body_text, body_html, placeholders, updated_at, updated_by FROM email_templates WHERE template_key = ${key} LIMIT 1`;
  return mapEmailTemplateFromDb(rows[0] || { template_key: key });
}

async function saveEmailTemplate(input = {}, authUser = null) {
  const database = db();
  await ensureEmailTemplateSchema(database);
  const key = String(input.key || input.templateKey || '').trim();
  const fallback = getDefaultEmailTemplate(key);
  if (!fallback) throw new Error('Unknown email template.');
  const subject = cleanTextForTemplate(input.subject || fallback.subject, 500);
  const bodyText = cleanTextForTemplate(input.bodyText || input.body_text || fallback.bodyText, 30000);
  const bodyHtml = cleanHtmlForTemplate(input.bodyHtml || input.body_html || '', 60000);
  const updatedBy = authUser?.email || authUser?.name || 'CRM adviser';
  const [saved] = await database.sql`
    INSERT INTO email_templates (template_key, name, description, subject, body_text, body_html, placeholders, updated_by, updated_at)
    VALUES (${fallback.key}, ${fallback.name}, ${fallback.description}, ${subject}, ${bodyText}, ${bodyHtml}, CAST(${JSON.stringify(fallback.placeholders || [])} AS jsonb), ${updatedBy}, NOW())
    ON CONFLICT (template_key) DO UPDATE SET subject = EXCLUDED.subject, body_text = EXCLUDED.body_text, body_html = EXCLUDED.body_html, updated_by = EXCLUDED.updated_by, updated_at = NOW()
    RETURNING template_key, name, description, subject, body_text, body_html, placeholders, updated_at, updated_by`;
  return mapEmailTemplateFromDb(saved);
}

async function resetEmailTemplate(templateKey = '', authUser = null) {
  const database = db();
  await ensureEmailTemplateSchema(database);
  const fallback = getDefaultEmailTemplate(String(templateKey || '').trim());
  if (!fallback) throw new Error('Unknown email template.');
  const updatedBy = authUser?.email || authUser?.name || 'CRM adviser';
  const [saved] = await database.sql`
    INSERT INTO email_templates (template_key, name, description, subject, body_text, body_html, placeholders, updated_by, updated_at)
    VALUES (${fallback.key}, ${fallback.name}, ${fallback.description}, ${fallback.subject}, ${fallback.bodyText}, ${fallback.bodyHtml || null}, CAST(${JSON.stringify(fallback.placeholders || [])} AS jsonb), ${updatedBy}, NOW())
    ON CONFLICT (template_key) DO UPDATE SET subject = EXCLUDED.subject, body_text = EXCLUDED.body_text, body_html = EXCLUDED.body_html, updated_by = EXCLUDED.updated_by, updated_at = NOW()
    RETURNING template_key, name, description, subject, body_text, body_html, placeholders, updated_at, updated_by`;
  return mapEmailTemplateFromDb(saved);
}

function cleanTextForTemplate(value = '', limit = 30000) {
  return String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').slice(0, limit);
}

function renderTemplateText(value = '', context = {}) {
  return String(value || '').replace(/{{\s*([a-zA-Z0-9_.-]+)\s*}}/g, (_, key) => {
    const replacement = resolveTemplateValue(context, key);
    return replacement == null || replacement === '' ? '' : String(replacement);
  });
}

function resolveTemplateValue(context = {}, path = '') {
  return String(path || '').split('.').reduce((current, key) => (current && Object.prototype.hasOwnProperty.call(current, key) ? current[key] : ''), context);
}

async function buildEmailFromTemplate(templateKey, context = {}, fallback = {}) {
  const template = await getEmailTemplate(templateKey);
  const subject = renderTemplateText(template.subject || fallback.subject || '', context).trim() || fallback.subject || '';
  const rawHtml = template.bodyHtml || fallback.bodyHtml || '';
  const renderedHtml = cleanHtmlForTemplate(renderTemplateText(rawHtml, context), 180000);
  const bodyText = renderTemplateText(template.bodyText || fallback.bodyText || stripHtmlToText(renderedHtml), context).trim() || stripHtmlToText(renderedHtml);
  return {
    subject,
    bodyText,
    bodyHtml: renderedHtml ? editableTemplateBodyHtml(renderedHtml) : editableTemplateEmailHtml(bodyText || fallback.bodyText || ''),
  };
}

function editableTemplateBodyHtml(bodyHtml = '') {
  return `<div style="font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.3; color: #1f2933;">${cleanHtmlForTemplate(bodyHtml, 180000)}${buildEmailSignatureSpacer(18)}</div>`;
}

function editableTemplateEmailHtml(bodyText = '') {
  return `<div style="font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.3; color: #1f2933;">${String(bodyText || '')
    .split(/\n{2,}/)
    .filter((paragraph) => paragraph.trim())
    .map((paragraph) => `<p style="margin:0 0 10px 0; padding:0; line-height:1.3; mso-margin-top-alt:0; mso-margin-bottom-alt:10px;">${linkifyHtml(escapeHtml(paragraph).replace(/\n/g, '<br>'))}</p>`)
    .join('')}${buildEmailSignatureSpacer(18)}</div>`;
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


async function ensureEmailNotificationSchema(database = db()) {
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
  await database.sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_email_notifications_intake_draft_reminder_once ON email_notifications(related_record_id, template_key) WHERE related_record_type = 'intake_draft' AND template_key = 'assessment_incomplete_reminder' AND status IN ('Sending', 'Sent')`;
  await ensureEmailTemplateSchema(database);
}

async function pruneOldEmailNotifications(database = db()) {
  await database.sql`DELETE FROM email_notifications WHERE created_at < NOW() - INTERVAL '60 days'`;
}

function getEmailConfigStatus() {
  const tenantId = String(process.env.MICROSOFT_TENANT_ID || '').trim();
  const clientId = String(process.env.MICROSOFT_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.MICROSOFT_CLIENT_SECRET || '').trim();
  const fromEmail = String(process.env.MICROSOFT_NOTIFICATION_FROM_EMAIL || 'THiS@turnerhopkins.co.nz').trim();
  const fromName = String(process.env.MICROSOFT_NOTIFICATION_FROM_NAME || 'Turner Hopkins Immigration Specialists').trim();
  return {
    configured: Boolean(tenantId && clientId && clientSecret && fromEmail),
    fromEmail,
    fromName,
  };
}

function mapPersonalTaskFromDb(row) {
  return {
    id: row.id,
    adviserId: row.adviser_id || '',
    assignedById: row.assigned_by_id || '',
    delegated: Boolean(row.delegated),
    clientId: row.client_id || '',
    title: row.title || '',
    dueDate: toDateOnly(row.due_date),
    status: normalisePersonalTaskStatus(row.status),
    note: row.note || '',
  };
}

function mapCalendarEntryFromDb(row) {
  return {
    id: row.id,
    clientId: row.client_id || '',
    adviserId: row.adviser_id || '',
    title: row.title || '',
    appointmentType: normaliseAppointmentType(row.appointment_type),
    appointmentDate: toDateOnly(row.appointment_date),
    startTime: row.start_time || '',
    endTime: row.end_time || '',
    location: row.location || '',
    notes: row.notes || '',
    status: row.status === 'Completed' ? 'Completed' : 'Open',
  };
}


function mapLibraryEntryFromDb(row) {
  return {
    id: row.id,
    entryType: normaliseLibraryEntryType(row.entry_type),
    referenceCode: row.reference_code || '',
    title: row.title || '',
    category: normaliseLibraryCategory(row.category),
    status: normaliseLibraryStatus(row.status),
    officialUrl: row.official_url || '',
    versionLabel: row.version_label || '',
    acceptableUntil: toDateOnly(row.acceptable_until),
    relatedCaseTypes: parseJsonArray(row.related_case_types),
    relatedDocumentItems: parseJsonArray(row.related_document_items),
    internalSummary: row.internal_summary || '',
    adviserNotes: row.adviser_notes || '',
    lastReviewed: toDateOnly(row.last_reviewed),
    nextReviewDue: toDateOnly(row.next_review_due),
    reviewedBy: row.reviewed_by || '',
  };
}



function mapIntakeDraftFromDb(row = {}) {
  return {
    id: row.id || '',
    status: row.status || 'Draft',
    firstName: row.applicant_first_name || '',
    lastName: row.applicant_last_name || '',
    email: row.email || '',
    currentStep: Number(row.current_step || 2),
    progressPercent: Number(row.progress_percent || 0),
    payload: row.raw_payload && typeof row.raw_payload === 'object' ? row.raw_payload : {},
    uploads: row.uploaded_files && typeof row.uploaded_files === 'object' ? row.uploaded_files : {},
    expiresAt: row.expires_at || '',
    resumeEmailSentAt: row.resume_email_sent_at || '',
    reminderEmailSentAt: row.reminder_email_sent_at || '',
    reminderEmailSentBy: row.reminder_email_sent_by || '',
    submittedIntakeId: row.submitted_intake_id || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function crmIntakeResumeToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function crmIntakeResumeTokenHash(token = '') {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function crmIntakeResumeUrl(token = '') {
  const base = String(process.env.PUBLIC_INTAKE_FORM_URL || 'https://www.turnerhopkinsimmigration.co.nz/assessment').trim() || 'https://www.turnerhopkinsimmigration.co.nz/assessment';
  try { const url = new URL(base); url.searchParams.set('resume', token); return url.toString(); }
  catch { return `${base}${base.includes('?') ? '&' : '?'}resume=${encodeURIComponent(token)}`; }
}

async function sendIntakeDraftResumeEmail(draftId = '', authUser = null) {
  const database = db();
  const rows = await database.sql`SELECT id, resume_token_hash, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, reminder_email_sent_at, reminder_email_sent_by, submitted_intake_id, created_at, updated_at FROM intake_drafts WHERE id = ${nullableUuid(draftId)} LIMIT 1`;
  const row = rows[0];
  if (!row || row.status !== 'Draft') throw new Error('The incomplete assessment was not found.');
  const email = String(row.email || '').trim().toLowerCase();
  if (!isValidEmailAddress(email)) throw new Error('The incomplete assessment does not have a valid email address.');

  const token = crmIntakeResumeToken();
  const hash = crmIntakeResumeTokenHash(token);
  const resumeUrl = crmIntakeResumeUrl(token);
  const nextExpiry = new Date(Date.now() + (30 * 24 * 60 * 60 * 1000));
  const expiresDate = nextExpiry.toLocaleDateString('en-NZ', { timeZone: 'Pacific/Auckland', day: 'numeric', month: 'long', year: 'numeric' });
  const context = {
    firstName: row.applicant_first_name || 'there',
    applicantName: [row.applicant_first_name, row.applicant_last_name].filter(Boolean).join(' ') || 'Applicant',
    resumeUrl,
    progressPercent: Number(row.progress_percent || 0),
    expiresDate,
  };
  const emailDraft = await buildEmailFromTemplate('assessment_resume_link', context, {
    subject: 'Continue your Turner Hopkins assessment',
    bodyText: `Hi ${context.firstName},\n\nContinue your saved assessment here: ${resumeUrl}`,
  });
  const config = requireMicrosoftEmailConfig();
  await ensureEmailNotificationSchema(database);

  const previousHash = row.resume_token_hash || '';
  const previousExpiry = row.expires_at || null;
  const [refreshed] = await database.sql`UPDATE intake_drafts SET resume_token_hash = ${hash}, expires_at = NOW() + INTERVAL '30 days' WHERE id = ${row.id} RETURNING id, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, reminder_email_sent_at, reminder_email_sent_by, submitted_intake_id, created_at, updated_at`;
  const [log] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, template_key, from_email, from_name, to_email, subject, body_text, body_html, status, sent_by)
    VALUES ('intake_draft', ${refreshed.id}, 'assessment_resume_link', ${config.fromEmail}, ${config.fromName}, ${email}, ${emailDraft.subject}, ${emailDraft.bodyText}, ${emailDraft.bodyHtml}, 'Sending', ${authUser?.email || authUser?.name || 'CRM adviser'})
    RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
  try {
    const graphToken = await getMicrosoftGraphAccessToken(config);
    const sent = await sendMicrosoftGraphEmail({ config, token: graphToken, toEmail: email, subject: emailDraft.subject, bodyText: emailDraft.bodyText, bodyHtml: emailDraft.bodyHtml });
    const [sentLog] = await database.sql`UPDATE email_notifications SET status='Sent', sent_at=NOW(), provider_request_id=${sent.requestId || ''}, updated_at=NOW() WHERE id=${log.id} RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    const [draft] = await database.sql`UPDATE intake_drafts SET resume_email_sent_at=NOW() WHERE id=${refreshed.id} RETURNING id, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, reminder_email_sent_at, reminder_email_sent_by, submitted_intake_id, created_at, updated_at`;
    return { draft: mapIntakeDraftFromDb(draft), emailLog: mapEmailLogFromDb(sentLog) };
  } catch (error) {
    const message = String(error?.message || error).slice(0,1000);
    await database.sql`UPDATE email_notifications SET status='Failed', failed_at=NOW(), failure_message=${message}, updated_at=NOW() WHERE id=${log.id}`;
    if (previousHash) {
      await database.sql`UPDATE intake_drafts SET resume_token_hash=${previousHash}, expires_at=${previousExpiry} WHERE id=${refreshed.id}`;
    }
    throw error;
  }
}

async function sendIntakeDraftReminderEmail(draftId = '', authUser = null) {
  const database = db();
  const rows = await database.sql`SELECT id, resume_token_hash, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, reminder_email_sent_at, reminder_email_sent_by, submitted_intake_id, created_at, updated_at FROM intake_drafts WHERE id = ${nullableUuid(draftId)} LIMIT 1`;
  const row = rows[0];
  if (!row || row.status !== 'Draft') throw new Error('The incomplete assessment was not found.');
  if (row.reminder_email_sent_at) {
    const sentLabel = formatNzDateTime(row.reminder_email_sent_at);
    throw new Error(`A reminder has already been sent for this assessment${sentLabel ? ` (${sentLabel})` : ''}.`);
  }
  const email = String(row.email || '').trim().toLowerCase();
  if (!isValidEmailAddress(email)) throw new Error('The incomplete assessment does not have a valid email address.');

  const token = crmIntakeResumeToken();
  const hash = crmIntakeResumeTokenHash(token);
  const resumeUrl = crmIntakeResumeUrl(token);
  const nextExpiry = new Date(Date.now() + (30 * 24 * 60 * 60 * 1000));
  const expiresDate = nextExpiry.toLocaleDateString('en-NZ', { timeZone: 'Pacific/Auckland', day: 'numeric', month: 'long', year: 'numeric' });
  const context = {
    firstName: row.applicant_first_name || 'there',
    applicantName: [row.applicant_first_name, row.applicant_last_name].filter(Boolean).join(' ') || 'Applicant',
    resumeUrl,
    progressPercent: Number(row.progress_percent || 0),
    currentStep: Number(row.current_step || 2),
    expiresDate,
  };
  const emailDraft = await buildEmailFromTemplate('assessment_incomplete_reminder', context, {
    subject: 'A quick reminder to finish your Turner Hopkins assessment',
    bodyText: `Hi ${context.firstName},\n\nYou recently started a Turner Hopkins immigration assessment and saved it before completing it.\n\nYou are currently ${context.progressPercent}% through the assessment (step ${context.currentStep} of 8), so you can pick up from where you left off rather than starting again.\n\nContinue your assessment here:\n${resumeUrl}\n\nYour secure continuation link will remain available until ${expiresDate}.\n\nCompleting the assessment gives our team the information we need to understand your circumstances and identify the most useful next step.\n\nIf your plans have changed or you no longer want to continue, you can simply ignore this email.\n\nKind regards,\nTurner Hopkins Immigration Specialists`,
  });
  const config = requireMicrosoftEmailConfig();
  await ensureEmailNotificationSchema(database);

  // Claim the one-time reminder before rotating the continuation token. The partial unique
  // index makes simultaneous clicks safe: only one request can remain Sending/Sent.
  let log;
  try {
    [log] = await database.sql`
      INSERT INTO email_notifications (related_record_type, related_record_id, template_key, from_email, from_name, to_email, subject, body_text, body_html, status, sent_by)
      VALUES ('intake_draft', ${row.id}, 'assessment_incomplete_reminder', ${config.fromEmail}, ${config.fromName}, ${email}, ${emailDraft.subject}, ${emailDraft.bodyText}, ${emailDraft.bodyHtml}, 'Sending', ${authUser?.email || authUser?.name || 'CRM adviser'})
      RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
  } catch (error) {
    if (/idx_email_notifications_intake_draft_reminder_once|duplicate key|unique constraint/i.test(String(error?.message || error))) {
      throw new Error('A reminder is already being sent or has already been sent for this assessment.');
    }
    throw error;
  }

  const previousHash = row.resume_token_hash || '';
  const previousExpiry = row.expires_at || null;
  let refreshed;
  try {
    [refreshed] = await database.sql`UPDATE intake_drafts SET resume_token_hash = ${hash}, expires_at = NOW() + INTERVAL '30 days' WHERE id = ${row.id} AND reminder_email_sent_at IS NULL RETURNING id, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, reminder_email_sent_at, reminder_email_sent_by, submitted_intake_id, created_at, updated_at`;
    if (!refreshed) throw new Error('A reminder has already been sent for this assessment.');

    const graphToken = await getMicrosoftGraphAccessToken(config);
    const sent = await sendMicrosoftGraphEmail({ config, token: graphToken, toEmail: email, subject: emailDraft.subject, bodyText: emailDraft.bodyText, bodyHtml: emailDraft.bodyHtml });
    const sentBy = authUser?.email || authUser?.name || 'CRM adviser';
    const [sentLog] = await database.sql`UPDATE email_notifications SET status='Sent', sent_at=NOW(), provider_request_id=${sent.requestId || ''}, updated_at=NOW() WHERE id=${log.id} RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    const [draft] = await database.sql`UPDATE intake_drafts SET resume_email_sent_at=NOW(), reminder_email_sent_at=NOW(), reminder_email_sent_by=${sentBy} WHERE id=${refreshed.id} RETURNING id, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, reminder_email_sent_at, reminder_email_sent_by, submitted_intake_id, created_at, updated_at`;
    return { draft: mapIntakeDraftFromDb(draft), emailLog: mapEmailLogFromDb(sentLog) };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    await database.sql`UPDATE email_notifications SET status='Failed', failed_at=NOW(), failure_message=${message}, updated_at=NOW() WHERE id=${log.id}`;
    if (refreshed && previousHash) {
      await database.sql`UPDATE intake_drafts SET resume_token_hash=${previousHash}, expires_at=${previousExpiry} WHERE id=${row.id} AND reminder_email_sent_at IS NULL`;
    }
    throw error;
  }
}

async function deleteIntakeDraft(draftId = '') {
  const id = nullableUuid(draftId);
  if (!id) throw new Error('Incomplete assessment ID is required.');
  const rows = await db().sql`SELECT uploaded_files,submitted_intake_id FROM intake_drafts WHERE id=${id} LIMIT 1`;
  const uploads = rows[0]?.uploaded_files && typeof rows[0].uploaded_files === 'object' ? rows[0].uploaded_files : {};
  const store = getStore({ name: 'intake-uploads', consistency: 'strong' });
  for (const item of Object.values(rows[0]?.submitted_intake_id ? {} : uploads)) {
    if (!item?.blobKey) continue;
    try { await store.delete(item.blobKey); } catch (error) { console.warn('Unable to delete incomplete assessment upload', error?.message || error); }
  }
  await db().sql`DELETE FROM intake_drafts WHERE id=${id}`;
}

function mapIntakeEnquiryFromDb(row = {}) {
  return {
    id: row.id,
    status: normaliseIntakeStatus(row.status),
    assignedAdviserId: row.assigned_adviser_id || '',
    firstName: row.applicant_first_name || '',
    lastName: row.applicant_last_name || '',
    email: row.email || '',
    phone: row.phone || '',
    currentLocation: row.current_location || '',
    citizenship: row.citizenship || '',
    dateOfBirth: toDateOnly(row.date_of_birth),
    currentVisaType: row.current_visa_type || '',
    currentVisaExpiry: toDateOnly(row.current_visa_expiry),
    targetPathway: row.target_pathway || '',
    urgency: row.urgency || '',
    flags: parseJsonObject(row.flags),
    rawPayload: parseJsonObject(row.raw_payload),
    adviserAssessmentNotes: row.adviser_assessment_notes || '',
    recommendedPathway: row.recommended_pathway || '',
    consultationOutcome: row.consultation_outcome || '',
    convertedClientId: row.converted_client_id || '',
    createdAt: toDateTimeLabel(row.created_at),
    updatedAt: toDateTimeLabel(row.updated_at),
  };
}


function mapSeminarFromDb(row = {}) {
  return {
    id: row.id,
    title: row.title || 'Turner Hopkins immigration seminar',
    seminarDate: toDateOnly(row.seminar_date),
    seminarTime: row.seminar_time || '',
    timezone: row.timezone || 'Pacific/Auckland',
    presenterName: row.presenter_name || '',
    presenterEmail: row.presenter_email || '',
    presenterBookingUrl: row.presenter_booking_url || '',
    zoomLink: row.zoom_link || '',
    zoomPassword: row.zoom_password || '',
    status: SEMINAR_STATUSES.includes(row.status) ? row.status : 'Active',
    registrationOpen: row.registration_open !== false,
    internalNotes: row.internal_notes || '',
    createdAt: toDateTimeLabel(row.created_at),
    updatedAt: toDateTimeLabel(row.updated_at),
  };
}

function mapSeminarRegistrationFromDb(row = {}) {
  const status = SEMINAR_REGISTRATION_STATUSES.includes(row.status) ? row.status : 'New';
  return {
    id: row.id,
    seminarId: row.seminar_id || '',
    status,
    fullName: row.full_name || '',
    dateOfBirth: toDateOnly(row.date_of_birth),
    citizenshipCountry: row.citizenship_country || '',
    residenceCountry: row.residence_country || '',
    timezone: row.timezone || 'UTC',
    email: row.email || '',
    partnershipStatus: row.partnership_status || '',
    highestQualification: row.highest_qualification || '',
    currentOccupation: row.current_occupation || '',
    workHistory: row.work_history || '',
    healthCharacterIssues: row.health_character_issues || '',
    englishAbility: row.english_ability || '',
    rawPayload: parseJsonObject(row.raw_payload),
    reviewedBy: row.reviewed_by || '',
    approvedAt: toDateTimeLabel(row.approved_at),
    declinedAt: toDateTimeLabel(row.declined_at),
    createdAt: toDateTimeLabel(row.created_at),
    updatedAt: toDateTimeLabel(row.updated_at),
  };
}

function mapClientFromDb(row, stages, deadlines, billing, portalMessages = [], portalDocuments = []) {
  const clientStages = stages
    .filter((stage) => stage.client_id === row.id)
    .map((stage) => ({
      id: stage.stage_key,
      dbId: stage.id,
      label: stage.stage_label,
      mandatory: Boolean(stage.mandatory),
      applied: Boolean(stage.applied),
      completed: Boolean(stage.completed),
      completedDate: toDateOnly(stage.completed_date),
      sortOrder: Number(stage.sort_order),
    }));

  return {
    id: row.id,
    firstName: row.first_name || '',
    lastName: row.last_name || '',
    email: row.email || '',
    phone: row.phone || '',
    nationality: row.nationality || '',
    dateOfBirth: toDateOnly(row.date_of_birth),
    location: row.location || '',
    sharepointFolderUrl: row.sharepoint_folder_url || '',
    oneLawClientNumber: row.one_law_client_number || '',
    matterName: row.matter_name || '',
    caseStrategy: row.case_strategy || '',
    caseType: row.case_type || CASE_TYPES[0],
    primaryAdviserId: row.primary_adviser_id || '',
    backupAdviserId: row.backup_adviser_id || '',
    priority: row.priority || 'Normal',
    clientStatus: row.client_status || 'Active',
    nextAction: row.next_action || '',
    nextActionDue: toDateOnly(row.next_action_due),
    nextActionLog: parseNextActionLog(row.next_action_log),
    matterStatus: normaliseMatterStatus(row.matter_status, row.client_status, row.next_action),
    matterReviewDate: toDateOnly(row.matter_review_date),
    matterActivity: parseMatterActivity(row.matter_activity),
    portalEnabled: Boolean(row.portal_enabled),
    portalEmail: row.portal_email || '',
    portalStatusUpdate: row.portal_status_update || '',
    portalNextStep: row.portal_next_step || '',
    portalVisibleDocumentIds: parseJsonArray(row.portal_visible_document_ids),
    portalVisibleDeadlineIds: parseJsonArray(row.portal_visible_deadline_ids),
    portalVisibleAppointmentIds: parseJsonArray(row.portal_visible_appointment_ids),
    portalVisibleBillingIds: parseJsonArray(row.portal_visible_billing_ids),
    portalResourceSettings: parsePortalResourceSettings(row.portal_resource_settings),
    portalAccessCodeSet: Boolean(row.portal_access_code_hash),
    portalLastPublishedAt: toDateTimeLabel(row.portal_last_published_at),
    portalLastAccessedAt: toDateTimeLabel(row.portal_last_accessed_at),
    notes: row.notes || '',
    familyMembers: parseFamilyMembers(row.family_members),
    documentChecklist: parseDocumentChecklist(row.document_checklist),
    portalMessages: (portalMessages || [])
      .filter((message) => message.client_id === row.id && (message.message_type || 'client_note') === 'adviser_action')
      .map(mapPortalMessageFromDb),
    portalDocuments: (portalDocuments || [])
      .filter((document) => document.client_id === row.id)
      .map(mapPortalDocumentFromDb),
    stages: normaliseStages(clientStages),
    deadlines: deadlines
      .filter((deadline) => deadline.client_id === row.id)
      .map((deadline) => ({
        id: deadline.id,
        type: deadline.deadline_type,
        date: toDateOnly(deadline.deadline_date),
        note: deadline.note || '',
        actionStatus: normaliseDeadlineActionStatus(deadline.action_status || defaultDeadlineActionStatus(deadline.deadline_type)),
        reviewDate: toDateOnly(deadline.review_date),
      })),
    billing: billing
      .filter((item) => item.client_id === row.id)
      .map((item) => ({
        id: item.id,
        milestone: item.milestone || '',
        dueDate: toDateOnly(item.due_date),
        amount: Number(item.amount || 0),
        status: normaliseBillingStatus(item.status),
        invoiceNo: item.invoice_no || '',
        triggerType: normaliseBillingTriggerType(item.billing_trigger_type),
        stageKey: normaliseStageKey(item.billing_stage_key || ''),
      })),
  };
}

function normaliseAdviserAvailability(value = '') {
  return String(value || '').toLowerCase() === 'away' ? 'Away' : 'Available';
}

function normaliseProfilePhotoUrl(value = '') {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text.startsWith('data:image/')) return text.slice(0, 500000);
  if (/^https?:\/\//i.test(text)) return text.slice(0, 2000);
  return '';
}

function mapPortalMessageFromDb(row = {}) {
  return {
    id: row.id,
    clientId: row.client_id || '',
    portalEmail: row.portal_email || '',
    messageType: row.message_type || 'client_note',
    title: row.title || '',
    message: row.message || '',
    status: row.status === 'Reviewed' ? 'Reviewed' : 'New',
    createdAt: toDateTimeLabel(row.created_at),
  };
}

function mapPortalDocumentFromDb(row = {}) {
  return {
    id: row.id,
    clientId: row.client_id || '',
    title: row.title || row.file_name || 'Client portal PDF',
    category: row.category || 'THiS instructions',
    description: row.description || '',
    fileName: row.file_name || '',
    fileType: row.file_type || 'application/pdf',
    fileSize: Number(row.file_size || 0),
    visibleToClient: row.visible_to_client !== false,
    uploadedBy: row.uploaded_by || '',
    uploadedAt: toDateTimeLabel(row.uploaded_at),
  };
}

async function saveAdviserPreferences(adviserId, preferences = {}) {
  const database = db();
  const rows = await database.sql`
    UPDATE advisers
       SET preferences = ${JSON.stringify(normaliseJsonObject(preferences))}::jsonb,
           updated_at = NOW()
     WHERE id = ${adviserId}
     RETURNING id, name, role, email, login_email, access_role, profile_photo_url, availability_status, phone, licence, active, preferences
  `;
  if (!rows[0]) throw new Error('Adviser profile could not be updated.');
  return mapAdviserFromDb(rows[0]);
}

async function saveAdviser(adviser = {}) {
  const database = db();
  const id = isUuid(adviser.id) ? adviser.id : null;
  const accessRole = normaliseCrmAccessRole(adviser.accessRole || adviser.access_role);
  const licence = String(adviser.licence || adviser.license || adviser.liaLicence || adviser.lia_licence || '').trim();

  if (id) {
    const currentRows = await database.sql`SELECT id, access_role FROM advisers WHERE id = ${id} LIMIT 1`;
    const current = currentRows[0] || null;
    if (current && normaliseCrmAccessRole(current.access_role) === 'Admin' && (accessRole !== 'Admin' || adviser.active === false)) {
      const otherAdmins = await database.sql`SELECT COUNT(*)::int AS count FROM advisers WHERE access_role = 'Admin' AND active = TRUE AND id <> ${id}`;
      if (Number(otherAdmins[0]?.count || 0) === 0) {
        throw new Error('At least one active adviser must retain the Admin role. Assign another administrator before changing or deactivating this profile.');
      }
    }

    const rows = await database.sql`
      UPDATE advisers
      SET name = ${adviser.name || 'Unnamed adviser'},
          role = ${adviser.role || ''},
          email = ${adviser.email || ''},
          login_email = ${adviser.loginEmail || adviser.login_email || ''},
          access_role = ${accessRole},
          profile_photo_url = ${normaliseProfilePhotoUrl(adviser.profilePhotoUrl || adviser.profile_photo_url || '')},
          availability_status = ${normaliseAdviserAvailability(adviser.availability || adviser.availabilityStatus || adviser.availability_status)},
          phone = ${adviser.phone || ''},
          licence = ${licence},
          active = ${adviser.active !== false},
          preferences = ${JSON.stringify(normaliseJsonObject(adviser.preferences))}::jsonb,
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, name, role, email, login_email, access_role, profile_photo_url, availability_status, phone, licence, active, preferences
    `;
    return mapAdviserFromDb(rows[0]);
  }

  const rows = await database.sql`
    INSERT INTO advisers (name, role, email, login_email, access_role, profile_photo_url, availability_status, phone, licence, active, preferences)
    VALUES (${adviser.name || 'New adviser'}, ${adviser.role || 'Licensed Immigration Adviser'}, ${adviser.email || ''}, ${adviser.loginEmail || adviser.login_email || ''}, ${accessRole}, ${normaliseProfilePhotoUrl(adviser.profilePhotoUrl || adviser.profile_photo_url || '')}, ${normaliseAdviserAvailability(adviser.availability || adviser.availabilityStatus || adviser.availability_status)}, ${adviser.phone || ''}, ${licence}, ${adviser.active !== false}, ${JSON.stringify(normaliseJsonObject(adviser.preferences))}::jsonb)
    RETURNING id, name, role, email, login_email, access_role, profile_photo_url, availability_status, phone, licence, active, preferences
  `;
  return mapAdviserFromDb(rows[0]);
}

async function deleteAdviser(adviserId, accessContext = {}) {
  const database = db();
  const id = isUuid(adviserId) ? adviserId : null;
  if (!id) {
    const error = new Error('The adviser profile could not be identified.');
    error.statusCode = 400;
    throw error;
  }

  if (String(accessContext.adviserId || '') === String(id)) {
    const error = new Error('You cannot delete the adviser profile currently mapped to your own login. Map your login to another administrator profile first.');
    error.statusCode = 409;
    throw error;
  }

  const adviserRows = await database.sql`SELECT id, name, access_role, active FROM advisers WHERE id = ${id} LIMIT 1`;
  const adviser = adviserRows[0] || null;
  if (!adviser) {
    const error = new Error('That adviser profile no longer exists. Refresh the CRM and try again.');
    error.statusCode = 404;
    throw error;
  }

  if (normaliseCrmAccessRole(adviser.access_role) === 'Admin' && adviser.active !== false) {
    const otherAdmins = await database.sql`SELECT COUNT(*)::int AS count FROM advisers WHERE access_role = 'Admin' AND active = TRUE AND id <> ${id}`;
    if (Number(otherAdmins[0]?.count || 0) === 0) {
      const error = new Error('At least one active adviser must retain the Admin role. Assign another administrator before deleting this profile.');
      error.statusCode = 409;
      throw error;
    }
  }

  const referenceRows = await database.sql`
    SELECT
      (SELECT COUNT(*)::int FROM clients WHERE primary_adviser_id = ${id} OR backup_adviser_id = ${id}) AS clients,
      (SELECT COUNT(*)::int FROM commercial_clients WHERE primary_adviser_id = ${id} OR backup_adviser_id = ${id}) AS commercial_clients,
      (SELECT COUNT(*)::int FROM intake_enquiries WHERE assigned_adviser_id = ${id}) AS intake_enquiries,
      (SELECT COUNT(*)::int FROM agreement_sets WHERE adviser_id = ${id}) AS agreements,
      (SELECT COUNT(*)::int FROM personal_tasks WHERE adviser_id = ${id}) AS personal_tasks,
      (SELECT COUNT(*)::int FROM calendar_entries WHERE adviser_id = ${id}) AS calendar_entries,
      (SELECT COUNT(*)::int FROM adviser_booking_availability WHERE adviser_id = ${id}) AS booking_availability,
      (SELECT COUNT(*)::int FROM adviser_booking_blocks WHERE adviser_id = ${id}) AS booking_blocks,
      (SELECT COUNT(*)::int FROM consultation_booking_links WHERE adviser_id = ${id}) AS booking_links,
      (SELECT COUNT(*)::int FROM consultation_bookings WHERE adviser_id = ${id}) AS consultation_bookings,
      (SELECT COUNT(*)::int FROM live_chat_conversations WHERE assigned_adviser_id = ${id}) AS live_chats,
      (SELECT COUNT(*)::int FROM notification_recipient_settings WHERE adviser_ids @> CAST(${JSON.stringify([id])} AS jsonb)) AS notification_settings
  `;
  const references = referenceRows[0] || {};
  const labels = [
    ['clients', 'client record'],
    ['commercial_clients', 'commercial client'],
    ['intake_enquiries', 'intake enquiry'],
    ['agreements', 'agreement'],
    ['personal_tasks', 'personal task'],
    ['calendar_entries', 'calendar entry'],
    ['booking_availability', 'booking availability record'],
    ['booking_blocks', 'booking block'],
    ['booking_links', 'booking link'],
    ['consultation_bookings', 'consultation booking'],
    ['live_chats', 'live chat conversation'],
    ['notification_settings', 'notification recipient setting'],
  ];
  const linked = labels
    .map(([key, label]) => ({ key, label, count: Number(references[key] || 0) }))
    .filter((item) => item.count > 0);

  if (linked.length) {
    const summary = linked
      .map((item) => `${item.count} ${item.label}${item.count === 1 ? '' : 's'}`)
      .join(', ');
    const error = new Error(`This adviser cannot be deleted because the profile is still linked to ${summary}. Leave the adviser inactive, or remove/reassign those links first.`);
    error.statusCode = 409;
    throw error;
  }

  const deletedRows = await database.sql`DELETE FROM advisers WHERE id = ${id} RETURNING id`;
  if (!deletedRows[0]?.id) throw new Error('The adviser profile could not be deleted.');
  return deletedRows[0].id;
}


async function saveLibraryEntry(input = {}) {
  const database = db();
  const entry = normaliseLibraryEntryInput(input);
  const id = isUuid(entry.id) ? entry.id : null;

  if (id) {
    const rows = await database.sql`
      UPDATE library_entries
      SET entry_type = ${entry.entryType},
          reference_code = ${entry.referenceCode},
          title = ${entry.title || 'Untitled library item'},
          category = ${entry.category},
          status = ${entry.status},
          official_url = ${entry.officialUrl},
          version_label = ${entry.versionLabel},
          acceptable_until = ${nullableDate(entry.acceptableUntil)},
          related_case_types = CAST(${JSON.stringify(entry.relatedCaseTypes || [])} AS jsonb),
          related_document_items = CAST(${JSON.stringify(entry.relatedDocumentItems || [])} AS jsonb),
          internal_summary = ${entry.internalSummary},
          adviser_notes = ${entry.adviserNotes},
          last_reviewed = ${nullableDate(entry.lastReviewed)},
          next_review_due = ${nullableDate(entry.nextReviewDue)},
          reviewed_by = ${entry.reviewedBy},
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, entry_type, reference_code, title, category, status, official_url, version_label, acceptable_until, related_case_types, related_document_items, internal_summary, adviser_notes, last_reviewed, next_review_due, reviewed_by
    `;
    return mapLibraryEntryFromDb(rows[0]);
  }

  const rows = await database.sql`
    INSERT INTO library_entries (entry_type, reference_code, title, category, status, official_url, version_label, acceptable_until, related_case_types, related_document_items, internal_summary, adviser_notes, last_reviewed, next_review_due, reviewed_by)
    VALUES (${entry.entryType}, ${entry.referenceCode}, ${entry.title || 'Untitled library item'}, ${entry.category}, ${entry.status}, ${entry.officialUrl}, ${entry.versionLabel}, ${nullableDate(entry.acceptableUntil)}, CAST(${JSON.stringify(entry.relatedCaseTypes || [])} AS jsonb), CAST(${JSON.stringify(entry.relatedDocumentItems || [])} AS jsonb), ${entry.internalSummary}, ${entry.adviserNotes}, ${nullableDate(entry.lastReviewed)}, ${nullableDate(entry.nextReviewDue)}, ${entry.reviewedBy})
    RETURNING id, entry_type, reference_code, title, category, status, official_url, version_label, acceptable_until, related_case_types, related_document_items, internal_summary, adviser_notes, last_reviewed, next_review_due, reviewed_by
  `;
  return mapLibraryEntryFromDb(rows[0]);
}

async function deleteLibraryEntry(entryId) {
  if (!isUuid(entryId)) return;
  await db().sql`DELETE FROM library_entries WHERE id = ${entryId}`;
}

async function updatePortalMessageStatus(clientId, messageId, status = 'Reviewed') {
  if (!isUuid(clientId) || !isUuid(messageId)) return;
  await db().sql`
    UPDATE client_portal_messages
    SET status = ${status === 'Reviewed' ? 'Reviewed' : 'New'}, updated_at = NOW()
    WHERE id = ${messageId} AND client_id = ${clientId}
  `;
}

async function uploadPortalDocument(clientId, input = {}, user = null) {
  if (!isUuid(clientId)) throw new Error('Save the client record before uploading portal PDFs.');
  const title = String(input.title || input.fileName || 'Client portal PDF').trim().slice(0, 180) || 'Client portal PDF';
  const category = normalisePortalDocumentCategory(input.category);
  const description = String(input.description || '').trim().slice(0, 1000);
  const fileName = sanitiseFileName(input.fileName || `${title}.pdf`);
  const fileType = String(input.fileType || 'application/pdf').slice(0, 120);
  if (fileType !== 'application/pdf') throw new Error('Only PDF files can be uploaded for the client portal.');
  const base64 = String(input.dataBase64 || '').replace(/^data:application\/pdf;base64,/, '');
  if (!base64) throw new Error('The PDF upload did not include any file data.');
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) throw new Error('The PDF file could not be read.');
  const maxBytes = 4 * 1024 * 1024;
  if (buffer.length > maxBytes) throw new Error('Portal PDFs must be under 4 MB for this version.');
  const fileSize = Number(input.fileSize || buffer.length);
  const documentId = crypto.randomUUID();
  const blobKey = `clients/${clientId}/portal-documents/${documentId}-${fileName}`;
  const store = getStore({ name: PORTAL_DOCUMENT_STORE, consistency: 'strong' });
  await store.set(blobKey, buffer, { metadata: { clientId, documentId, fileName, fileType, title } });
  await db().sql`
    INSERT INTO client_portal_documents (id, client_id, title, category, description, file_name, file_type, file_size, blob_key, visible_to_client, uploaded_by)
    VALUES (${documentId}, ${clientId}, ${title}, ${category}, ${description}, ${fileName}, ${fileType}, ${fileSize}, ${blobKey}, ${input.visibleToClient !== false}, ${user?.email || user?.name || ''})
  `;
  await db().sql`UPDATE clients SET portal_last_published_at = NOW(), updated_at = NOW() WHERE id = ${clientId}`;
}

async function updatePortalDocument(clientId, input = {}) {
  if (!isUuid(clientId) || !isUuid(input.id)) return;
  const title = String(input.title || input.fileName || 'Client portal PDF').trim().slice(0, 180) || 'Client portal PDF';
  const category = normalisePortalDocumentCategory(input.category);
  const description = String(input.description || '').trim().slice(0, 1000);
  await db().sql`
    UPDATE client_portal_documents
    SET title = ${title}, category = ${category}, description = ${description}, visible_to_client = ${input.visibleToClient !== false}, updated_at = NOW()
    WHERE id = ${input.id} AND client_id = ${clientId}
  `;
  await db().sql`UPDATE clients SET portal_last_published_at = NOW(), updated_at = NOW() WHERE id = ${clientId}`;
}

async function deletePortalDocument(clientId, documentId) {
  if (!isUuid(clientId) || !isUuid(documentId)) return;
  const rows = await db().sql`SELECT blob_key FROM client_portal_documents WHERE id = ${documentId} AND client_id = ${clientId} LIMIT 1`;
  const blobKey = rows[0]?.blob_key || '';
  await db().sql`DELETE FROM client_portal_documents WHERE id = ${documentId} AND client_id = ${clientId}`;
  await db().sql`UPDATE clients SET portal_last_published_at = NOW(), updated_at = NOW() WHERE id = ${clientId}`;
  if (blobKey) {
    try {
      const store = getStore({ name: PORTAL_DOCUMENT_STORE, consistency: 'strong' });
      await store.delete(blobKey);
    } catch (error) {
      console.warn('Portal document blob delete failed', error?.message || error);
    }
  }
}

function sanitiseFileName(value = '') {
  const cleaned = String(value || 'portal-document.pdf').replace(/[^a-zA-Z0-9._ -]+/g, '').replace(/\s+/g, '-').slice(0, 120);
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned || 'portal-document'}.pdf`;
}

function normalisePortalDocumentCategory(value = '') {
  const allowed = ['INZ form', 'INZ guide', 'THiS instructions', 'Evidence checklist', 'Template', 'Other'];
  return allowed.includes(value) ? value : 'THiS instructions';
}


async function saveIntakeEnquiry(input = {}) {
  const intake = normaliseIntakeInput(input);
  if (!isUuid(intake.id)) throw new Error('A saved intake enquiry is required.');
  const flags = buildIntakeFlags(intake.rawPayload);
  const rows = await db().sql`
    UPDATE intake_enquiries
    SET status = ${intake.status},
        assigned_adviser_id = ${nullableUuid(intake.assignedAdviserId)},
        applicant_first_name = ${intake.firstName},
        applicant_last_name = ${intake.lastName},
        email = ${intake.email},
        phone = ${intake.phone},
        current_location = ${intake.currentLocation},
        citizenship = ${intake.citizenship},
        date_of_birth = ${nullableDate(intake.dateOfBirth)},
        current_visa_type = ${intake.currentVisaType},
        current_visa_expiry = ${nullableDate(intake.currentVisaExpiry)},
        target_pathway = ${intake.targetPathway},
        urgency = ${intake.urgency},
        flags = CAST(${JSON.stringify(flags)} AS jsonb),
        raw_payload = CAST(${JSON.stringify(intake.rawPayload)} AS jsonb),
        adviser_assessment_notes = ${intake.adviserAssessmentNotes},
        recommended_pathway = ${intake.recommendedPathway},
        consultation_outcome = ${intake.consultationOutcome},
        updated_at = NOW()
    WHERE id = ${intake.id}
    RETURNING id, status, assigned_adviser_id, applicant_first_name, applicant_last_name, email, phone, current_location, citizenship, date_of_birth, current_visa_type, current_visa_expiry, target_pathway, urgency, flags, raw_payload, adviser_assessment_notes, recommended_pathway, consultation_outcome, converted_client_id, created_at, updated_at
  `;
  if (!rows[0]) throw new Error('Intake enquiry was not found.');
  return mapIntakeEnquiryFromDb(rows[0]);
}


async function downloadIntakeUpload(intakeId, kind) {
  if (!isUuid(intakeId)) throw new Error('A saved intake record is required.');
  const uploadKind = String(kind || '').trim();
  if (!['applicantCv', 'partnerCv'].includes(uploadKind)) throw new Error('That intake upload type is not available.');
  const rows = await db().sql`SELECT raw_payload FROM intake_enquiries WHERE id = ${intakeId} LIMIT 1`;
  const payload = rows[0]?.raw_payload && typeof rows[0].raw_payload === 'object' ? rows[0].raw_payload : {};
  const metadata = payload.intakeUploads?.[uploadKind] || payload[uploadKind] || null;
  if (!metadata?.blobKey) throw new Error('No uploaded CV is recorded for this intake.');
  const store = getStore({ name: INTAKE_UPLOAD_STORE, consistency: 'strong' });
  const arrayBuffer = await store.get(metadata.blobKey, { type: 'arrayBuffer', consistency: 'strong' });
  if (!arrayBuffer) throw new Error('The uploaded CV could not be found in storage.');
  return {
    kind: uploadKind,
    fileName: metadata.fileName || 'intake-cv.pdf',
    fileType: metadata.fileType || 'application/octet-stream',
    fileSize: metadata.fileSize || arrayBuffer.byteLength,
    dataBase64: Buffer.from(arrayBuffer).toString('base64'),
  };
}

async function archiveIntakeEnquiries(intakeIds = [], user = null) {
  const ids = [...new Set((Array.isArray(intakeIds) ? intakeIds : [intakeIds]).filter(isUuid))];
  if (!ids.length) throw new Error('Select at least one contact or intake form to archive.');
  if (ids.length > MAX_BULK_INTAKE_ARCHIVE) throw new Error(`Archive requests are limited to ${MAX_BULK_INTAKE_ARCHIVE} records at a time.`);
  const items = [];
  const summary = { requested: ids.length, archived: 0, alreadyArchived: 0, purgedFiles: 0, purgedBytes: 0, purgeFailures: 0 };
  const actor = user?.email || user?.name || 'CRM adviser';
  for (const intakeId of ids) {
    const rows = await db().sql`SELECT id, status, raw_payload FROM intake_enquiries WHERE id = ${intakeId} LIMIT 1`;
    const row = rows[0];
    if (!row) continue;
    const payload = parseJsonObject(row.raw_payload);
    const existingMeta = payload.intakeArchive && typeof payload.intakeArchive === 'object' ? payload.intakeArchive : {};
    const wasArchived = String(row.status || '') === INTAKE_ARCHIVE_STATUS;
    const previousStatus = wasArchived ? normaliseRestorableIntakeStatus(existingMeta.previousStatus) : normaliseRestorableIntakeStatus(row.status);
    const archiveRunAt = new Date().toISOString();
    const archivedAt = wasArchived ? (existingMeta.archivedAt || archiveRunAt) : archiveRunAt;
    const preArchiveMeta = { ...existingMeta, firstArchivedAt: existingMeta.firstArchivedAt || existingMeta.archivedAt || archiveRunAt, archivedAt, archivedBy: wasArchived ? (existingMeta.archivedBy || actor) : actor, previousStatus, lastArchiveRunAt: archiveRunAt, lastArchiveRunBy: actor, purgedUploadCount: Number(existingMeta.purgedUploadCount || 0), purgedBytes: Number(existingMeta.purgedBytes || 0), purgeFailedCount: Number(existingMeta.purgeFailedCount || 0), purgedFileNames: Array.isArray(existingMeta.purgedFileNames) ? existingMeta.purgedFileNames : [] };
    const preArchivePayload = { ...payload, intakeArchive: preArchiveMeta };
    if (!wasArchived) await db().sql`UPDATE intake_enquiries SET status = ${INTAKE_ARCHIVE_STATUS}, raw_payload = CAST(${JSON.stringify(preArchivePayload)} AS jsonb), updated_at = NOW() WHERE id = ${intakeId}`;
    const purge = await purgeIntakeUploadBlobs(preArchivePayload, { reason: 'Archived from THiS CRM' });
    const archiveMeta = { ...preArchiveMeta, lastArchiveRunAt: new Date().toISOString(), lastArchiveRunBy: actor, purgedUploadCount: Number(existingMeta.purgedUploadCount || 0) + purge.deletedCount, purgedBytes: Number(existingMeta.purgedBytes || 0) + purge.deletedBytes, purgeFailedCount: purge.failedCount, purgedFileNames: [...new Set([...(Array.isArray(existingMeta.purgedFileNames) ? existingMeta.purgedFileNames : []), ...purge.deletedFileNames])].slice(0, 20) };
    const nextPayload = { ...purge.payload, intakeArchive: archiveMeta };
    const updated = await db().sql`UPDATE intake_enquiries SET status = ${INTAKE_ARCHIVE_STATUS}, raw_payload = CAST(${JSON.stringify(nextPayload)} AS jsonb), updated_at = NOW() WHERE id = ${intakeId} RETURNING id, status, assigned_adviser_id, applicant_first_name, applicant_last_name, email, phone, current_location, citizenship, date_of_birth, current_visa_type, current_visa_expiry, target_pathway, urgency, flags, raw_payload, adviser_assessment_notes, recommended_pathway, consultation_outcome, converted_client_id, created_at, updated_at`;
    if (updated[0]) items.push(mapIntakeEnquiryFromDb(updated[0]));
    summary[wasArchived ? 'alreadyArchived' : 'archived'] += 1;
    summary.purgedFiles += purge.deletedCount;
    summary.purgedBytes += purge.deletedBytes;
    summary.purgeFailures += purge.failedCount;
  }
  return { items, summary };
}

async function restoreIntakeEnquiry(intakeId, user = null) {
  if (!isUuid(intakeId)) throw new Error('A valid archived enquiry is required.');
  const rows = await db().sql`SELECT id, status, raw_payload FROM intake_enquiries WHERE id = ${intakeId} LIMIT 1`;
  const row = rows[0];
  if (!row) throw new Error('The archived enquiry was not found.');
  if (String(row.status || '') !== INTAKE_ARCHIVE_STATUS) throw new Error('This enquiry is not archived.');
  const payload = parseJsonObject(row.raw_payload);
  const nextStatus = normaliseRestorableIntakeStatus(payload.intakeArchive?.previousStatus);
  const nextPayload = { ...payload, intakeArchive: { ...(payload.intakeArchive && typeof payload.intakeArchive === 'object' ? payload.intakeArchive : {}), restoredAt: new Date().toISOString(), restoredBy: user?.email || user?.name || 'CRM adviser' } };
  const updated = await db().sql`UPDATE intake_enquiries SET status = ${nextStatus}, raw_payload = CAST(${JSON.stringify(nextPayload)} AS jsonb), updated_at = NOW() WHERE id = ${intakeId} RETURNING id, status, assigned_adviser_id, applicant_first_name, applicant_last_name, email, phone, current_location, citizenship, date_of_birth, current_visa_type, current_visa_expiry, target_pathway, urgency, flags, raw_payload, adviser_assessment_notes, recommended_pathway, consultation_outcome, converted_client_id, created_at, updated_at`;
  if (!updated[0]) throw new Error('The archived enquiry could not be restored.');
  return mapIntakeEnquiryFromDb(updated[0]);
}

async function deleteIntakeEnquiry(intakeId) {
  if (!isUuid(intakeId)) return { deleted: false, purgedFiles: 0, purgedBytes: 0, purgeFailures: 0 };
  const rows = await db().sql`SELECT raw_payload, converted_client_id FROM intake_enquiries WHERE id = ${intakeId} LIMIT 1`;
  const row = rows[0];
  if (!row || row.converted_client_id) return { deleted: false, purgedFiles: 0, purgedBytes: 0, purgeFailures: 0 };
  const purge = await purgeIntakeUploadBlobs(parseJsonObject(row.raw_payload), { reason: 'Intake enquiry deleted' });
  if (purge.failedCount > 0) {
    await db().sql`UPDATE intake_enquiries SET raw_payload = CAST(${JSON.stringify(purge.payload)} AS jsonb), updated_at = NOW() WHERE id = ${intakeId}`;
    throw new Error(`The enquiry was not deleted because ${purge.failedCount} uploaded CV file${purge.failedCount === 1 ? '' : 's'} could not be removed from storage. Please retry.`);
  }
  await db().sql`DELETE FROM intake_enquiries WHERE id = ${intakeId} AND converted_client_id IS NULL`;
  return { deleted: true, purgedFiles: purge.deletedCount, purgedBytes: purge.deletedBytes, purgeFailures: purge.failedCount };
}

async function permanentlyDeleteIntakeEnquiry(intakeId, user = null) {
  if (!isUuid(intakeId)) throw new Error('A valid enquiry is required.');
  const rows = await db().sql`SELECT raw_payload FROM intake_enquiries WHERE id = ${intakeId} LIMIT 1`;
  const row = rows[0];
  if (!row) return { deleted: false, purgedFiles: 0, purgedBytes: 0, purgeFailures: 0 };
  const purge = await purgeIntakeUploadBlobs(parseJsonObject(row.raw_payload), { reason: `Permanently deleted by ${user?.email || user?.name || 'CRM administrator'}` });
  if (purge.failedCount > 0) {
    await db().sql`UPDATE intake_enquiries SET raw_payload = CAST(${JSON.stringify(purge.payload)} AS jsonb), updated_at = NOW() WHERE id = ${intakeId}`;
    throw new Error(`The archived enquiry was not deleted because ${purge.failedCount} uploaded CV file${purge.failedCount === 1 ? '' : 's'} could not be removed from storage. Retry file cleanup first.`);
  }
  await db().sql`DELETE FROM intake_enquiries WHERE id = ${intakeId}`;
  return { deleted: true, purgedFiles: purge.deletedCount, purgedBytes: purge.deletedBytes, purgeFailures: purge.failedCount };
}

async function purgeIntakeUploadBlobs(payload = {}, options = {}) {
  const nextPayload = payload && typeof payload === 'object' && !Array.isArray(payload) ? { ...payload } : {};
  const nextUploads = nextPayload.intakeUploads && typeof nextPayload.intakeUploads === 'object' && !Array.isArray(nextPayload.intakeUploads) ? { ...nextPayload.intakeUploads } : {};
  const store = getStore({ name: INTAKE_UPLOAD_STORE, consistency: 'strong' });
  const processedKeys = new Set();
  const result = { payload: nextPayload, deletedCount: 0, deletedBytes: 0, failedCount: 0, deletedFileNames: [] };
  for (const kind of ['applicantCv', 'partnerCv']) {
    const metadata = nextUploads[kind] || nextPayload[kind];
    if (!metadata || typeof metadata !== 'object') continue;
    const blobKey = String(metadata.blobKey || '').trim();
    if (!blobKey) continue;
    let purged = false;
    if (processedKeys.has(blobKey)) purged = true;
    else {
      try {
        await store.delete(blobKey);
        processedKeys.add(blobKey);
        purged = true;
        result.deletedCount += 1;
        result.deletedBytes += Math.max(0, Number(metadata.fileSize || 0) || 0);
        if (metadata.fileName) result.deletedFileNames.push(String(metadata.fileName).slice(0, 180));
      } catch (error) {
        console.warn('Intake upload blob delete failed', blobKey, kind, error?.message || error);
        result.failedCount += 1;
      }
    }
    if (purged) {
      const archivedMetadata = { ...metadata, originalFileName: metadata.originalFileName || metadata.fileName || '', fileName: '', blobKey: '', purged: true, purgedAt: new Date().toISOString(), purgeReason: String(options.reason || 'Archived').slice(0, 240) };
      nextUploads[kind] = archivedMetadata;
      if (nextPayload[kind] && typeof nextPayload[kind] === 'object') nextPayload[kind] = archivedMetadata;
    }
  }
  nextPayload.intakeUploads = nextUploads;
  result.payload = nextPayload;
  return result;
}

function normaliseRestorableIntakeStatus(value) {
  const text = String(value || '').trim();
  if (INTAKE_STATUSES.includes(text)) return text;
  if (/converted|signed client/i.test(text)) return 'Converted';
  if (/spam|duplicate/i.test(text)) return 'Spam / Duplicate';
  return 'Contacted';
}

async function convertIntakeToClient(intakeId) {
  if (!isUuid(intakeId)) throw new Error('A saved intake enquiry is required.');
  const rows = await db().sql`SELECT id, status, assigned_adviser_id, applicant_first_name, applicant_last_name, email, phone, current_location, citizenship, date_of_birth, current_visa_type, current_visa_expiry, target_pathway, urgency, flags, raw_payload, adviser_assessment_notes, recommended_pathway, consultation_outcome, converted_client_id, created_at, updated_at FROM intake_enquiries WHERE id = ${intakeId} LIMIT 1`;
  const row = rows[0];
  if (!row) throw new Error('Intake enquiry was not found.');
  if (row.converted_client_id) return { client: await readSingleClient(row.converted_client_id), intakeEnquiry: mapIntakeEnquiryFromDb(row) };

  const intake = mapIntakeEnquiryFromDb(row);
  const clientDraft = buildClientFromIntake(intake);
  const saved = await saveClient(clientDraft);
  await db().sql`UPDATE intake_enquiries SET status = 'Converted', converted_client_id = ${saved.id}, updated_at = NOW() WHERE id = ${intakeId}`;
  await db().sql`
    UPDATE agreement_sets
       SET client_id = ${saved.id}, updated_at = NOW()
     WHERE intake_id = ${intakeId}
       AND client_id IS NULL
  `;
  return { client: await readSingleClient(saved.id), intakeEnquiry: { ...intake, status: 'Converted', convertedClientId: saved.id } };
}

function normaliseIntakeInput(input = {}) {
  const rawPayload = normaliseEditableIntakePayload(input);
  return {
    id: input.id,
    status: normaliseIntakeStatus(input.status),
    assignedAdviserId: input.assignedAdviserId || input.assigned_adviser_id || '',
    firstName: cleanIntakeText(rawPayload.firstName || input.firstName || input.applicantFirstName || input.applicant_first_name, 400),
    lastName: cleanIntakeText(rawPayload.lastName || input.lastName || input.applicantLastName || input.applicant_last_name, 400),
    email: cleanIntakeText(rawPayload.email || input.email, 400),
    phone: cleanIntakeText(rawPayload.phone || input.phone, 400),
    currentLocation: cleanIntakeText(rawPayload.currentLocation || input.currentLocation || input.current_location, 400),
    citizenship: cleanIntakeText(rawPayload.citizenship || input.citizenship, 400),
    dateOfBirth: cleanIntakeText(rawPayload.dateOfBirth || input.dateOfBirth || input.date_of_birth, 20),
    currentVisaType: cleanIntakeText(rawPayload.currentVisaType || input.currentVisaType || input.current_visa_type, 400),
    currentVisaExpiry: cleanIntakeText(rawPayload.currentVisaExpiry || input.currentVisaExpiry || input.current_visa_expiry, 20),
    targetPathway: cleanIntakeText(rawPayload.targetPathway || input.targetPathway || input.target_pathway, 400),
    urgency: cleanIntakeText(rawPayload.urgency || input.urgency, 80),
    rawPayload,
    adviserAssessmentNotes: cleanIntakeText(input.adviserAssessmentNotes || input.adviser_assessment_notes, 12000),
    recommendedPathway: cleanIntakeText(input.recommendedPathway || input.recommended_pathway, 4000),
    consultationOutcome: cleanIntakeText(input.consultationOutcome || input.consultation_outcome, 4000),
  };
}

function normaliseEditableIntakePayload(input = {}) {
  const source = input.rawPayload && typeof input.rawPayload === 'object'
    ? input.rawPayload
    : input.raw_payload && typeof input.raw_payload === 'object'
      ? input.raw_payload
      : {};
  const payload = cleanIntakePayloadValue({ ...source });
  const topLevel = {
    firstName: input.firstName || input.applicantFirstName || input.applicant_first_name,
    lastName: input.lastName || input.applicantLastName || input.applicant_last_name,
    email: input.email,
    phone: input.phone,
    citizenship: input.citizenship,
    dateOfBirth: input.dateOfBirth || input.date_of_birth,
    currentLocation: input.currentLocation || input.current_location,
    currentVisaType: input.currentVisaType || input.current_visa_type,
    currentVisaExpiry: input.currentVisaExpiry || input.current_visa_expiry,
    targetPathway: input.targetPathway || input.target_pathway,
    urgency: input.urgency,
  };
  Object.entries(topLevel).forEach(([key, value]) => {
    if (!payload[key] && value) payload[key] = cleanIntakeText(value, 12000);
  });
  if (payload.dateOfBirth) payload.dateOfBirthAge = calculateIntakeAge(payload.dateOfBirth);
  return payload;
}

function cleanIntakePayloadValue(value) {
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => cleanIntakePayloadValue(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [cleanIntakeText(key, 80), cleanIntakePayloadValue(item)]));
  }
  if (typeof value === 'boolean') return value;
  return cleanIntakeText(value, 12000);
}

function cleanIntakeText(value, max = 12000) {
  return String(value || '').trim().slice(0, max);
}

function calculateIntakeAge(value) {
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

function daysUntilIntakeDate(value) {
  const iso = nullableDate(value);
  if (!iso) return null;
  const target = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((target.getTime() - today.getTime()) / 86400000);
}

function buildIntakeFlags(payload = {}) {
  const visaDays = daysUntilIntakeDate(payload.currentVisaExpiry);
  const urgentDays = daysUntilIntakeDate(payload.urgentDeadline);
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

function normaliseIntakeStatus(value) {
  const text = String(value || '').trim();
  if (text === INTAKE_ARCHIVE_STATUS) return INTAKE_ARCHIVE_STATUS;
  if (INTAKE_STATUSES.includes(text)) return text;
  if (/converted|signed client/i.test(text)) return 'Converted';
  if (['Reviewing', 'Consultation booked', 'Agreement sent', 'Not proceeding'].includes(text)) return 'Contacted';
  if (/spam|duplicate/i.test(text)) return 'Spam / Duplicate';
  return 'New';
}

function buildClientFromIntake(intake = {}) {
  const payload = intake.rawPayload || {};
  const familyMembers = [];
  if (payload.partnerFullName || payload.partnerName || payload.partnerCitizenship) {
    familyMembers.push({
      id: `member-${Date.now()}-partner`,
      relationship: 'Spouse/Partner',
      name: String(payload.partnerFullName || payload.partnerName || '').trim(),
      nationality: String(payload.partnerCitizenship || '').trim(),
      dateOfBirth: String(payload.partnerDateOfBirth || '').trim(),
    });
  }
  if (Array.isArray(payload.children)) {
    payload.children.forEach((child, index) => {
      if (!child || !(child.fullName || child.dateOfBirth || child.citizenship)) return;
      familyMembers.push({
        id: `member-${Date.now()}-child-${index}`,
        relationship: 'Child',
        name: String(child.fullName || '').trim(),
        nationality: String(child.citizenship || '').trim(),
        dateOfBirth: String(child.dateOfBirth || '').trim(),
      });
    });
  }
  const strategyParts = [
    'Converted from website intake form.',
    intake.recommendedPathway ? `Recommended pathway: ${intake.recommendedPathway}` : '',
    payload.helpNeeded ? `Client goal/help needed: ${payload.helpNeeded}` : '',
    payload.desiredTimeframe ? `Preferred timing: ${payload.desiredTimeframe}` : '',
    payload.currentVisaType || payload.currentVisaExpiry ? `Current visa: ${[payload.currentVisaType, payload.currentVisaExpiry ? `expires ${payload.currentVisaExpiry}` : ''].filter(Boolean).join(' ')}` : '',
    payload.hasNzJobOffer || payload.employerName || payload.jobTitle ? `NZ employment: ${[payload.hasNzJobOffer, payload.jobTitle, payload.employerName, payload.nzJobLocation, payload.payRate ? `Pay ${payload.payRate}${payload.nzPayCurrency ? ` ${payload.nzPayCurrency}` : ''}` : ''].filter(Boolean).join(' · ')}` : '',
    payload.healthIssues ? `Health declaration: ${payload.healthIssues}${payload.healthDetails ? ` - ${payload.healthDetails}` : ''}` : '',
    [payload.characterIssues, payload.characterConvictions, payload.characterPendingCharges, payload.deportationRemoval].some(Boolean) ? `Character declaration: ${[payload.characterIssues, payload.characterConvictions, payload.characterPendingCharges, payload.deportationRemoval].filter(Boolean).join(' · ')}${payload.characterDetails ? ` - ${payload.characterDetails}` : ''}` : '',
    intake.adviserAssessmentNotes ? `Adviser assessment notes: ${intake.adviserAssessmentNotes}` : '',
  ].filter(Boolean).join('\n\n');

  const notes = [
    `Intake source: ${payload.submittedVia || 'Website intake form'}`,
    payload.preferredContactMethod ? `Preferred contact: ${payload.preferredContactMethod}` : '',
    payload.additionalInfo ? `Additional intake comments: ${payload.additionalInfo}` : '',
    payload.relationshipBackground ? `Relationship background: ${payload.relationshipBackground}` : '',
    Array.isArray(payload.children) && payload.children.length ? `Children: ${payload.children.map((child, index) => `${index + 1}. ${[child.fullName, child.dateOfBirth, child.citizenship, child.includedInApplication ? `Included: ${child.includedInApplication}` : ''].filter(Boolean).join(' · ')}`).join('\n')}` : '',
    payload.qualificationName || payload.highestQualification ? `Qualification: ${[payload.highestQualification, payload.qualificationName, payload.qualificationInstitution, payload.qualificationCountry, payload.nzqaAssessed ? `NZQA: ${payload.nzqaAssessed}` : ''].filter(Boolean).join(' · ')}` : '',
    payload.qualificationDetails ? `Qualification details: ${payload.qualificationDetails}` : '',
    payload.currentEmployer || payload.currentEmploymentStatus ? `Current employment: ${[payload.currentEmploymentStatus, payload.occupation, payload.currentEmployer, payload.employmentCountry, payload.annualSalary ? `Pay ${payload.annualSalary}${payload.salaryCurrency ? ` ${payload.salaryCurrency}` : ''}` : ''].filter(Boolean).join(' · ')}` : '',
    payload.employmentDetails ? `Employment details: ${payload.employmentDetails}` : '',
    payload.previousWorkHistory ? `Previous work history: ${payload.previousWorkHistory}` : '',
    payload.availableFunds ? `Available funds: ${payload.availableFunds}${payload.fundsCurrency ? ` ${payload.fundsCurrency}` : ''}` : '',
    payload.investmentFunds ? `Investment funds: ${payload.investmentFunds}${payload.investmentCurrency ? ` ${payload.investmentCurrency}` : payload.fundsCurrency ? ` ${payload.fundsCurrency}` : ''}` : '',
    payload.fundsDetails ? `Funds/investment details: ${payload.fundsDetails}` : '',
    payload.immigrationHistoryDetails ? `Immigration history details: ${payload.immigrationHistoryDetails}` : '',
    payload.nzTravelHistory ? `NZ travel history: ${payload.nzTravelHistory}` : '',
  ].filter(Boolean).join('\n\n');

  return {
    firstName: intake.firstName || payload.firstName || '',
    lastName: intake.lastName || payload.lastName || 'Unnamed client',
    email: intake.email || payload.email || '',
    phone: intake.phone || payload.phone || '',
    nationality: intake.citizenship || payload.citizenship || '',
    dateOfBirth: intake.dateOfBirth || payload.dateOfBirth || '',
    location: payload.physicalAddress || intake.currentLocation || payload.currentLocation || '',
    matterName: intake.targetPathway || payload.targetPathway || '',
    caseStrategy: strategyParts,
    caseType: inferCaseTypeFromIntake(intake),
    primaryAdviserId: intake.assignedAdviserId || '',
    backupAdviserId: '',
    priority: intake.flags?.urgent ? 'High' : 'Normal',
    clientStatus: 'Active',
    nextAction: 'Complete onboarding and send agreement / client instructions.',
    nextActionDue: todayDateOnly(),
    nextActionLog: [],
    portalEnabled: false,
    portalEmail: intake.email || payload.email || '',
    portalStatusUpdate: '',
    portalNextStep: '',
    portalVisibleDocumentIds: [],
    portalVisibleDeadlineIds: [],
    portalVisibleAppointmentIds: [],
    portalVisibleBillingIds: [],
    notes,
    stages: normaliseStages(buildStages(['instruction-sent', 'documentation-gathering'], [])),
    familyMembers,
    documentChecklist: buildDocumentChecklist(),
    deadlines: intake.currentVisaExpiry ? [{ type: 'Visa Expiry Date', date: intake.currentVisaExpiry, note: 'Captured from intake form.' }] : [],
    billing: [],
  };
}

function inferCaseTypeFromIntake(intake = {}) {
  const text = `${intake.targetPathway || ''} ${intake.recommendedPathway || ''} ${intake.rawPayload?.helpNeeded || ''}`.toLowerCase();
  if (/active investor|investor|investment/.test(text)) return 'Active Investor';
  if (/partner|partnership|spouse|de facto/.test(text)) return /residence/.test(text) ? 'Partner Residence' : 'Partner WV Only';
  if (/green list/.test(text)) return 'SMC Residence - Green List';
  if (/skilled migrant|smc|residence|resident/.test(text)) return 'SMC Residence - Points';
  if (/employer|aewv|work visa|work/.test(text)) return 'AEWV Only';
  if (/student/.test(text)) return 'Student Visa (Intl)';
  if (/visitor|visit/.test(text)) return 'Visitor Visa';
  if (/citizenship/.test(text)) return 'Citizenship';
  if (/permanent residence|prv/.test(text)) return 'Permanent Residence';
  if (/parent retirement/.test(text)) return 'Parent Retirement';
  if (/parent/.test(text)) return 'Parent Residence';
  if (/specific purpose/.test(text)) return 'Specific Purpose Work Visa';
  return CASE_TYPES[0];
}

async function saveClient(input = {}, authUser = null) {
  const database = db();
  const client = normaliseClientInput(input);
  const poolClient = await database.pool.connect();

  try {
    await poolClient.query('BEGIN');

    let clientId = isUuid(client.id) ? client.id : null;

    let nextActionLog = normaliseNextActionLog(client.nextActionLog);

    if (clientId) {
      const existingRows = await poolClient.query(
        `SELECT next_action, next_action_due, next_action_log FROM clients WHERE id = $1 FOR UPDATE`,
        [clientId]
      );
      const existing = existingRows.rows[0];
      if (existing) {
        nextActionLog = buildNextActionLog(existing, client);
      }

      await poolClient.query(
        `UPDATE clients
         SET first_name = $1, last_name = $2, email = $3, phone = $4, nationality = $5, date_of_birth = $6, location = $7, sharepoint_folder_url = $8, one_law_client_number = $9,
             matter_name = $10, case_strategy = $11, case_type = $12, primary_adviser_id = $13, backup_adviser_id = $14,
             priority = $15, client_status = $16, next_action = $17, next_action_due = $18, next_action_log = $19::jsonb,
             matter_status = $20, matter_review_date = $21, matter_activity = $22::jsonb,
             portal_enabled = $23, portal_email = $24, portal_status_update = $25, portal_next_step = $26,
             portal_visible_document_ids = $27::jsonb, portal_visible_deadline_ids = $28::jsonb, portal_visible_appointment_ids = $29::jsonb, portal_visible_billing_ids = $30::jsonb,
             portal_resource_settings = $31::jsonb,
             portal_access_code_hash = COALESCE($32, portal_access_code_hash), portal_last_published_at = CASE WHEN $33 THEN NOW() ELSE portal_last_published_at END,
             notes = $34, family_members = $35::jsonb, document_checklist = $36::jsonb, updated_at = NOW()
         WHERE id = $37`,
        [client.firstName, client.lastName || 'Unnamed client', client.email, client.phone, client.nationality, nullableDate(client.dateOfBirth), client.location, client.sharepointFolderUrl, client.oneLawClientNumber, client.matterName, client.caseStrategy, client.caseType, nullableUuid(client.primaryAdviserId), nullableUuid(client.backupAdviserId), client.priority, client.clientStatus, client.nextAction, nullableDate(client.nextActionDue), JSON.stringify(nextActionLog), client.matterStatus, nullableDate(client.matterReviewDate), JSON.stringify(client.matterActivity || []), client.portalEnabled, client.portalEmail, client.portalStatusUpdate, client.portalNextStep, JSON.stringify(client.portalVisibleDocumentIds || []), JSON.stringify(client.portalVisibleDeadlineIds || []), JSON.stringify(client.portalVisibleAppointmentIds || []), JSON.stringify(client.portalVisibleBillingIds || []), JSON.stringify(client.portalResourceSettings || {}), client.portalNewAccessCode ? hashPortalAccessCode(client.portalNewAccessCode) : null, client.portalPublishNow, client.notes, JSON.stringify(client.familyMembers || []), JSON.stringify(client.documentChecklist || []), clientId]
      );
    } else {
      const result = await poolClient.query(
        `INSERT INTO clients (first_name, last_name, email, phone, nationality, date_of_birth, location, sharepoint_folder_url, one_law_client_number, matter_name, case_strategy, case_type, primary_adviser_id, backup_adviser_id, priority, client_status, next_action, next_action_due, next_action_log, matter_status, matter_review_date, matter_activity, portal_enabled, portal_email, portal_status_update, portal_next_step, portal_visible_document_ids, portal_visible_deadline_ids, portal_visible_appointment_ids, portal_visible_billing_ids, portal_resource_settings, portal_access_code_hash, portal_last_published_at, notes, family_members, document_checklist)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::jsonb, $20, $21, $22::jsonb, $23, $24, $25, $26, $27::jsonb, $28::jsonb, $29::jsonb, $30::jsonb, $31::jsonb, $32, CASE WHEN $33 THEN NOW() ELSE NULL END, $34, $35::jsonb, $36::jsonb)
         RETURNING id`,
        [client.firstName, client.lastName || 'Unnamed client', client.email, client.phone, client.nationality, nullableDate(client.dateOfBirth), client.location, client.sharepointFolderUrl, client.oneLawClientNumber, client.matterName, client.caseStrategy, client.caseType, nullableUuid(client.primaryAdviserId), nullableUuid(client.backupAdviserId), client.priority, client.clientStatus, client.nextAction, nullableDate(client.nextActionDue), JSON.stringify(nextActionLog), client.matterStatus, nullableDate(client.matterReviewDate), JSON.stringify(client.matterActivity || []), client.portalEnabled, client.portalEmail, client.portalStatusUpdate, client.portalNextStep, JSON.stringify(client.portalVisibleDocumentIds || []), JSON.stringify(client.portalVisibleDeadlineIds || []), JSON.stringify(client.portalVisibleAppointmentIds || []), JSON.stringify(client.portalVisibleBillingIds || []), JSON.stringify(client.portalResourceSettings || {}), client.portalNewAccessCode ? hashPortalAccessCode(client.portalNewAccessCode) : null, client.portalPublishNow, client.notes, JSON.stringify(client.familyMembers || []), JSON.stringify(client.documentChecklist || [])]
      );
      clientId = result.rows[0].id;
    }


    await poolClient.query('DELETE FROM client_stages WHERE client_id = $1', [clientId]);
    for (const stage of client.stages) {
      await poolClient.query(
        `INSERT INTO client_stages (client_id, stage_key, stage_label, mandatory, applied, completed, completed_date, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [clientId, stage.id, stage.label, Boolean(stage.mandatory), Boolean(stage.applied), Boolean(stage.completed), nullableDate(stage.completedDate), Number(stage.sortOrder || 0)]
      );
    }

    await poolClient.query('DELETE FROM client_deadlines WHERE client_id = $1', [clientId]);
    for (const deadline of client.deadlines) {
      if (!deadline.type && !deadline.date) continue;
      const deadlineType = deadline.type || DEADLINE_TYPES[0];
      await poolClient.query(
        `INSERT INTO client_deadlines (client_id, deadline_type, deadline_date, note, action_status, review_date)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [clientId, deadlineType, nullableDate(deadline.date), deadline.note || '', normaliseDeadlineActionStatus(deadline.actionStatus || defaultDeadlineActionStatus(deadlineType)), nullableDate(deadline.reviewDate)]
      );
    }

    const retainedBillingIds = client.billing.map((item) => item.id).filter(isUuid);
    if (retainedBillingIds.length) {
      await poolClient.query('DELETE FROM billing_milestones WHERE client_id = $1 AND NOT (id = ANY($2::uuid[]))', [clientId, retainedBillingIds]);
    } else {
      await poolClient.query('DELETE FROM billing_milestones WHERE client_id = $1', [clientId]);
    }

    for (const item of client.billing) {
      if (!item.milestone) continue;
      if (isUuid(item.id)) {
        const updateResult = await poolClient.query(
          `UPDATE billing_milestones
           SET milestone = $3, due_date = $4, amount = $5, status = $6, invoice_no = $7, billing_trigger_type = $8, billing_stage_key = $9
           WHERE id = $1 AND client_id = $2`,
          [item.id, clientId, item.milestone, nullableDate(item.dueDate), Number(item.amount || 0), normaliseBillingStatus(item.status), item.invoiceNo || '', normaliseBillingTriggerType(item.triggerType), item.stageKey || null]
        );
        if (updateResult.rowCount > 0) continue;
        await poolClient.query(
          `INSERT INTO billing_milestones (id, client_id, milestone, due_date, amount, status, invoice_no, billing_trigger_type, billing_stage_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [item.id, clientId, item.milestone, nullableDate(item.dueDate), Number(item.amount || 0), normaliseBillingStatus(item.status), item.invoiceNo || '', normaliseBillingTriggerType(item.triggerType), item.stageKey || null]
        );
      } else {
        await poolClient.query(
          `INSERT INTO billing_milestones (client_id, milestone, due_date, amount, status, invoice_no, billing_trigger_type, billing_stage_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [clientId, item.milestone, nullableDate(item.dueDate), Number(item.amount || 0), normaliseBillingStatus(item.status), item.invoiceNo || '', normaliseBillingTriggerType(item.triggerType), item.stageKey || null]
        );
      }
    }

    await poolClient.query('COMMIT');

    let portalAccessEmailLog = null;
    if (client.portalPublishNow && client.portalEnabled && client.portalNewAccessCode && isValidEmailAddress(client.portalEmail || client.email)) {
      try {
        portalAccessEmailLog = await sendPortalAccessEmail({ ...client, id: clientId }, client.portalNewAccessCode, authUser);
      } catch (emailError) {
        console.warn('Portal access email failed', emailError?.message || emailError);
      }
    }

    return { ...client, id: clientId, nextActionLog, portalAccessEmailLog };
  } catch (error) {
    await poolClient.query('ROLLBACK');
    throw error;
  } finally {
    poolClient.release();
  }
}

async function saveCalendarEntry(input = {}) {
  const database = db();
  const entry = normaliseCalendarEntryInput(input);
  const id = isUuid(entry.id) ? entry.id : null;

  if (id) {
    const rows = await database.sql`
      UPDATE calendar_entries
      SET client_id = ${nullableUuid(entry.clientId)},
          adviser_id = ${nullableUuid(entry.adviserId)},
          title = ${entry.title || 'Appointment'},
          appointment_type = ${normaliseAppointmentType(entry.appointmentType)},
          appointment_date = ${nullableDate(entry.appointmentDate) || todayDateOnly()},
          start_time = ${entry.startTime || ''},
          end_time = ${entry.endTime || ''},
          location = ${entry.location || ''},
          notes = ${entry.notes || ''},
          status = ${entry.status === 'Completed' ? 'Completed' : 'Open'},
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, client_id, adviser_id, title, appointment_type, appointment_date, start_time, end_time, location, notes, status
    `;
    return mapCalendarEntryFromDb(rows[0]);
  }

  const rows = await database.sql`
    INSERT INTO calendar_entries (client_id, adviser_id, title, appointment_type, appointment_date, start_time, end_time, location, notes, status)
    VALUES (${nullableUuid(entry.clientId)}, ${nullableUuid(entry.adviserId)}, ${entry.title || 'Appointment'}, ${normaliseAppointmentType(entry.appointmentType)}, ${nullableDate(entry.appointmentDate) || todayDateOnly()}, ${entry.startTime || ''}, ${entry.endTime || ''}, ${entry.location || ''}, ${entry.notes || ''}, ${entry.status === 'Completed' ? 'Completed' : 'Open'})
    RETURNING id, client_id, adviser_id, title, appointment_type, appointment_date, start_time, end_time, location, notes, status
  `;
  return mapCalendarEntryFromDb(rows[0]);
}

async function deleteCalendarEntry(entryId) {
  if (!isUuid(entryId)) return;
  await db().sql`DELETE FROM calendar_entries WHERE id = ${entryId}`;
}

async function savePersonalTask(input = {}, accessContext = {}, authUser = null) {
  const database = db();
  const incoming = normalisePersonalTaskInput(input);
  const id = isUuid(incoming.id) ? incoming.id : null;
  const actorId = accessContext.adviserId || '';
  let original = null;
  let task = incoming;
  if (id) {
    const existing = await database.sql`SELECT id, adviser_id, assigned_by_id, delegated, client_id, title, due_date, status, note FROM personal_tasks WHERE id = ${id}`;
    if (!existing.length) throw Object.assign(new Error('Task not found. Refresh before making changes.'), { statusCode: 404 });
    original = mapPersonalTaskFromDb(existing[0]);
    if (original.delegated) {
      if (!actorId || (accessContext.role !== 'Admin' && actorId !== original.assignedById && actorId !== original.adviserId)) {
        throw Object.assign(new Error('Only the assigning adviser or assigned colleague can update this task.'), { statusCode: 403 });
      }
      // Assignees can update progress and notes, but cannot silently reassign or rewrite instructions.
      if (actorId === original.adviserId && actorId !== original.assignedById && accessContext.role !== 'Admin') {
        task = { ...original, status: incoming.status, note: incoming.note };
      } else {
        task = { ...incoming, assignedById: original.assignedById, delegated: true };
      }
    } else if (incoming.delegated) {
      if (!actorId) throw Object.assign(new Error('A linked adviser login is needed to delegate tasks.'), { statusCode: 400 });
      task = { ...incoming, assignedById: actorId };
    } else task = { ...incoming, assignedById: '' };
  } else if (incoming.delegated) {
    if (!actorId) throw Object.assign(new Error('A linked adviser login is needed to delegate tasks.'), { statusCode: 400 });
    task = { ...incoming, assignedById: actorId, status: 'Assigned' };
  }
  if (task.delegated && !['Assigned','In Progress','Completed'].includes(task.status)) task.status = 'Assigned';
  if (task.delegated && (!isUuid(task.clientId) || !isUuid(task.adviserId) || task.adviserId === task.assignedById)) {
    throw Object.assign(new Error('Delegated work needs a linked client and a different assigned team member.'), { statusCode: 400 });
  }
  let rows;
  if (id) {
    rows = await database.sql`
      UPDATE personal_tasks
      SET adviser_id = ${nullableUuid(task.adviserId)}, assigned_by_id = ${nullableUuid(task.assignedById)},
          delegated = ${Boolean(task.delegated)}, client_id = ${nullableUuid(task.clientId)},
          title = ${task.title || 'Untitled task'}, due_date = ${nullableDate(task.dueDate)},
          status = ${normalisePersonalTaskStatus(task.status)}, note = ${task.note || ''}, updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, adviser_id, assigned_by_id, delegated, client_id, title, due_date, status, note`;
  } else {
    rows = await database.sql`
      INSERT INTO personal_tasks (adviser_id, assigned_by_id, delegated, client_id, title, due_date, status, note)
      VALUES (${nullableUuid(task.adviserId)}, ${nullableUuid(task.assignedById)}, ${Boolean(task.delegated)}, ${nullableUuid(task.clientId)}, ${task.title || 'Untitled task'}, ${nullableDate(task.dueDate)}, ${normalisePersonalTaskStatus(task.status)}, ${task.note || ''})
      RETURNING id, adviser_id, assigned_by_id, delegated, client_id, title, due_date, status, note`;
  }
  const personalTask = mapPersonalTaskFromDb(rows[0]);
  let notification = null;
  if (personalTask.delegated) {
    const newAssignment = !original?.delegated || original.adviserId !== personalTask.adviserId;
    const changedStatus = Boolean(original?.delegated && original.status !== personalTask.status);
    if (newAssignment || changedStatus) {
      try {
        notification = await sendDelegatedTaskNotification(personalTask, newAssignment ? 'assigned' : 'progress', accessContext, authUser);
      } catch (error) {
        // Never roll back a successfully saved task because Microsoft Graph is unavailable.
        console.error('Delegated task notification failed', { taskId: personalTask.id, message: String(error?.message || error) });
        notification = { status: 'Failed', message: 'Task saved, but the email notification could not be sent.' };
      }
    }
  }
  return { personalTask, notification };
}

async function sendDelegatedTaskNotification(task, kind, accessContext, authUser) {
  const database = db();
  const recipientId = kind === 'assigned' ? task.adviserId : (accessContext.adviserId === task.assignedById ? task.adviserId : task.assignedById);
  const [recipient] = await database.sql`SELECT id, name, email, login_email FROM advisers WHERE id = ${recipientId} AND active = TRUE`;
  if (!recipient) return { status: 'Skipped', message: 'Recipient not found or inactive.' };
  const recipientEmail = String(recipient.email || recipient.login_email || '').trim();
  if (!recipientEmail) return { status: 'Skipped', message: 'Recipient has no email configured.' };
  const [assigner] = await database.sql`SELECT name FROM advisers WHERE id = ${task.assignedById}`;
  const [assignee] = await database.sql`SELECT name FROM advisers WHERE id = ${task.adviserId}`;
  const [client] = await database.sql`SELECT first_name, last_name, case_type FROM clients WHERE id = ${task.clientId}`;
  const clientName = [client?.last_name, client?.first_name].filter(Boolean).join(', ') || 'Client matter';
  const subject = kind === 'assigned' ? `New task assigned: ${task.title}` : `Task updated (${task.status}): ${task.title}`;
  const bodyText = [
    `Hi ${recipient.name || 'colleague'},`, '',
    kind === 'assigned' ? `${assigner?.name || 'A colleague'} has assigned you a client task.` : `A colleague has updated progress on a shared client task.`,
    '', `Client / matter: ${clientName}`, `Task: ${task.title}`,
    `Assigned by: ${assigner?.name || 'Adviser'}`, `Assigned to: ${assignee?.name || 'Adviser'}`,
    `Status: ${task.status}`, `Due: ${task.dueDate || 'No due date'}`,
    task.note ? `Notes: ${task.note}` : '', '',
    'Open THiS CRM > My Work to review or update this task.', '', 'Turner Hopkins Immigration Specialists'
  ].filter(value => value !== null && value !== undefined).join('\n');
  // Record one notification event for troubleshooting and avoid sending again on an unchanged save.
  await ensureEmailNotificationSchema(database);
  const configStatus = getEmailConfigStatus();
  const sentBy = authUser?.email || accessContext.adviserId || 'CRM';
  const [log] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, client_id, template_key, from_email, from_name, to_email, subject, body_text, status, sent_by)
    VALUES ('delegated_task', ${task.id}, ${task.clientId}, 'delegated_task_notice', ${configStatus.fromEmail}, ${configStatus.fromName}, ${recipientEmail}, ${subject}, ${bodyText}, 'Sending', ${sentBy})
    RETURNING id`;
  try {
    const config = requireMicrosoftEmailConfig();
    const token = await getMicrosoftGraphAccessToken(config);
    const result = await sendMicrosoftGraphEmail({ config, token, toEmail: recipientEmail, subject, bodyText, bodyHtml: textToHtml(bodyText) });
    await database.sql`UPDATE email_notifications SET status = 'Sent', sent_at = NOW(), provider_request_id = ${result.requestId || ''}, updated_at = NOW() WHERE id = ${log.id}`;
    return { status: 'Sent' };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    await database.sql`UPDATE email_notifications SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW() WHERE id = ${log.id}`;
    return { status: 'Failed', message: 'Task saved, but Microsoft 365 could not send the notification.' };
  }
}

async function deletePersonalTask(taskId, accessContext = {}) {
  if (!isUuid(taskId)) return;
  const [task] = await db().sql`SELECT delegated, assigned_by_id FROM personal_tasks WHERE id = ${taskId}`;
  if (task?.delegated && accessContext.role !== 'Admin' && (!accessContext.adviserId || task.assigned_by_id !== accessContext.adviserId)) {
    throw Object.assign(new Error('Only the assigning adviser may delete delegated work.'), { statusCode: 403 });
  }
  await db().sql`DELETE FROM personal_tasks WHERE id = ${taskId}`;
}


async function saveSeminar(input = {}) {
  const seminar = normaliseSeminarInput(input);
  const database = db();
  if (isUuid(seminar.id)) {
    const rows = await database.sql`
      UPDATE seminars
         SET title = ${seminar.title}, seminar_date = ${nullableDate(seminar.seminarDate)}, seminar_time = ${seminar.seminarTime}, timezone = ${seminar.timezone}, presenter_name = ${seminar.presenterName}, presenter_email=COALESCE(${seminar.presenterEmail??null},presenter_email), presenter_booking_url=COALESCE(${seminar.presenterBookingUrl??null},presenter_booking_url), zoom_link = ${seminar.zoomLink}, zoom_password = ${seminar.zoomPassword}, status = ${seminar.status}, registration_open = ${seminar.registrationOpen}, internal_notes = ${seminar.internalNotes}, updated_at = NOW()
       WHERE id = ${seminar.id}
       RETURNING id, title, seminar_date, seminar_time, timezone, presenter_name, presenter_email, presenter_booking_url, zoom_link, zoom_password, status, registration_open, internal_notes, created_at, updated_at`;
    return mapSeminarFromDb(rows[0]);
  }
  const rows = await database.sql`
    INSERT INTO seminars (title, seminar_date, seminar_time, timezone, presenter_name, presenter_email, presenter_booking_url, zoom_link, zoom_password, status, registration_open, internal_notes)
    VALUES (${seminar.title}, ${nullableDate(seminar.seminarDate)}, ${seminar.seminarTime}, ${seminar.timezone}, ${seminar.presenterName}, ${seminar.presenterEmail??''}, ${seminar.presenterBookingUrl??''}, ${seminar.zoomLink}, ${seminar.zoomPassword}, ${seminar.status}, ${seminar.registrationOpen}, ${seminar.internalNotes})
    RETURNING id, title, seminar_date, seminar_time, timezone, presenter_name, presenter_email, presenter_booking_url, zoom_link, zoom_password, status, registration_open, internal_notes, created_at, updated_at`;
  return mapSeminarFromDb(rows[0]);
}

async function deleteSeminar(seminarId) {
  if (!isUuid(seminarId)) return;
  await db().sql`DELETE FROM seminars WHERE id = ${seminarId}`;
}


async function saveFeedbackSubmission(input = {}, user = null) {
  const id = String(input.id || '').trim();
  const status = normaliseFeedbackStatus(input.status);
  const reviewedBy = user?.email || user?.user_metadata?.full_name || input.reviewedBy || '';
  const payload = input.rawPayload && typeof input.rawPayload === 'object' ? input.rawPayload : {};
  if (id) {
    const rows = await db().sql`
      UPDATE feedback_submissions
      SET status = ${status},
          first_name = ${cleanText(input.firstName, 120)},
          last_name = ${cleanText(input.lastName, 120)},
          email = ${cleanText(input.email, 240)},
          phone = ${cleanText(input.phone, 120)},
          adviser_name = ${cleanText(input.adviserName, 200)},
          application_type = ${cleanText(input.applicationType, 240)},
          overall_rating = ${cleanText(input.overallRating, 80)},
          recommendation_rating = ${cleanText(input.recommendationRating, 80)},
          service_strengths = ${cleanText(input.serviceStrengths, 6000)},
          improvement_suggestions = ${cleanText(input.improvementSuggestions, 6000)},
          permission_to_contact = ${cleanText(input.permissionToContact, 40)},
          permission_to_use_feedback = ${cleanText(input.permissionToUseFeedback, 80)},
          raw_payload = CAST(${JSON.stringify(payload)} AS jsonb),
          reviewed_by = ${reviewedBy},
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, status, first_name, last_name, email, phone, adviser_name, application_type, overall_rating, recommendation_rating, service_strengths, improvement_suggestions, permission_to_contact, permission_to_use_feedback, raw_payload, reviewed_by, created_at, updated_at`;
    if (!rows[0]) throw new Error('Feedback submission not found.');
    return mapFeedbackSubmissionFromDb(rows[0]);
  }
  const rows = await db().sql`
    INSERT INTO feedback_submissions (status, first_name, last_name, email, phone, adviser_name, application_type, overall_rating, recommendation_rating, service_strengths, improvement_suggestions, permission_to_contact, permission_to_use_feedback, raw_payload, reviewed_by)
    VALUES (${status}, ${cleanText(input.firstName, 120)}, ${cleanText(input.lastName, 120)}, ${cleanText(input.email, 240)}, ${cleanText(input.phone, 120)}, ${cleanText(input.adviserName, 200)}, ${cleanText(input.applicationType, 240)}, ${cleanText(input.overallRating, 80)}, ${cleanText(input.recommendationRating, 80)}, ${cleanText(input.serviceStrengths, 6000)}, ${cleanText(input.improvementSuggestions, 6000)}, ${cleanText(input.permissionToContact, 40)}, ${cleanText(input.permissionToUseFeedback, 80)}, CAST(${JSON.stringify(payload)} AS jsonb), ${reviewedBy})
    RETURNING id, status, first_name, last_name, email, phone, adviser_name, application_type, overall_rating, recommendation_rating, service_strengths, improvement_suggestions, permission_to_contact, permission_to_use_feedback, raw_payload, reviewed_by, created_at, updated_at`;
  return mapFeedbackSubmissionFromDb(rows[0]);
}

async function deleteFeedbackSubmission(feedbackId = '') {
  const id = String(feedbackId || '').trim();
  if (!id) throw new Error('Feedback ID is required.');
  await db().sql`DELETE FROM feedback_submissions WHERE id = ${id}`;
}

async function saveSeminarRegistration(input = {}, authUser = null) {
  const registration = normaliseSeminarRegistrationInput(input);
  if (!isUuid(registration.id)) throw new Error('Registration ID is required.');
  const reviewedBy = authUser?.email || authUser?.name || input.reviewedBy || input.reviewed_by || '';
  const rows = await db().sql`
    UPDATE seminar_registrations
       SET status = ${registration.status}, reviewed_by = ${reviewedBy}, updated_at = NOW()
     WHERE id = ${registration.id}
     RETURNING id, seminar_id, status, full_name, date_of_birth, citizenship_country, residence_country, timezone, email, partnership_status, highest_qualification, current_occupation, work_history, health_character_issues, english_ability, raw_payload, reviewed_by, approved_at, declined_at, created_at, updated_at`;
  if (!rows[0]) throw new Error('Seminar registration not found.');
  return mapSeminarRegistrationFromDb(rows[0]);
}

function normaliseSeminarInput(input = {}) {
  const status = SEMINAR_STATUSES.includes(input.status) ? input.status : 'Active';
  return {
    id: String(input.id || '').trim(),
    title: cleanIntakeText(input.title || 'Turner Hopkins immigration seminar', 400),
    seminarDate: cleanIntakeText(input.seminarDate || input.seminar_date, 20),
    seminarTime: normaliseSeminarTimeInput(input.seminarTime || input.seminar_time),
    timezone: cleanIntakeText(input.timezone || 'Pacific/Auckland', 80),
    presenterName: cleanIntakeText(input.presenterName || input.presenter_name, 400),
    presenterEmail: input.presenterEmail===undefined&&input.presenter_email===undefined?undefined:cleanIntakeText(input.presenterEmail??input.presenter_email,320),
    presenterBookingUrl: input.presenterBookingUrl===undefined&&input.presenter_booking_url===undefined?undefined:cleanIntakeText(input.presenterBookingUrl??input.presenter_booking_url,2000),
    zoomLink: cleanIntakeText(input.zoomLink || input.zoom_link, 2000),
    zoomPassword: cleanIntakeText(input.zoomPassword || input.zoom_password, 400),
    status,
    registrationOpen: input.registrationOpen ?? input.registration_open ?? true,
    internalNotes: cleanIntakeText(input.internalNotes || input.internal_notes, 4000),
  };
}

function normaliseSeminarRegistrationInput(input = {}) {
  const status = SEMINAR_REGISTRATION_STATUSES.includes(input.status) ? input.status : 'New';
  return {
    id: String(input.id || '').trim(),
    seminarId: String(input.seminarId || input.seminar_id || '').trim(),
    status,
  };
}


async function saveConsultationType(input = {}) {
  const item = normaliseConsultationTypeInput(input);
  const database = db();
  if (isUuid(item.id)) {
    const rows = await database.sql`
      UPDATE consultation_types
         SET name = ${item.name}, duration_minutes = ${item.durationMinutes}, price_nzd = ${item.priceNzd}, paid = ${item.paid}, description = ${item.description}, active = ${item.active}, sort_order = ${item.sortOrder}, buffer_minutes = ${item.bufferMinutes}, updated_at = NOW()
       WHERE id = ${item.id}
       RETURNING id, name, duration_minutes, price_nzd, paid, description, active, sort_order, buffer_minutes, created_at, updated_at`;
    return mapConsultationTypeFromDb(rows[0]);
  }
  const rows = await database.sql`
    INSERT INTO consultation_types (name, duration_minutes, price_nzd, paid, description, active, sort_order, buffer_minutes)
    VALUES (${item.name}, ${item.durationMinutes}, ${item.priceNzd}, ${item.paid}, ${item.description}, ${item.active}, ${item.sortOrder}, ${item.bufferMinutes})
    RETURNING id, name, duration_minutes, price_nzd, paid, description, active, sort_order, buffer_minutes, created_at, updated_at`;
  return mapConsultationTypeFromDb(rows[0]);
}

async function deleteConsultationType(typeId) {
  if (!isUuid(typeId)) return;
  await db().sql`UPDATE consultation_types SET active = FALSE, updated_at = NOW() WHERE id = ${typeId}`;
}

async function saveBookingAvailability(input = {}) {
  const item = normaliseBookingAvailabilityInput(input);
  const database = db();
  if (!isUuid(item.adviserId)) throw new Error('Choose an adviser for this availability row.');
  if (isUuid(item.id)) {
    const rows = await database.sql`
      UPDATE adviser_booking_availability
         SET adviser_id = ${item.adviserId}, day_of_week = ${item.dayOfWeek}, start_time = ${item.startTime}, end_time = ${item.endTime}, consultation_type_ids = CAST(${JSON.stringify(item.consultationTypeIds)} AS jsonb), active = ${item.active}, updated_at = NOW()
       WHERE id = ${item.id}
       RETURNING id, adviser_id, day_of_week, start_time, end_time, consultation_type_ids, active, created_at, updated_at`;
    return mapBookingAvailabilityFromDb(rows[0]);
  }
  const rows = await database.sql`
    INSERT INTO adviser_booking_availability (adviser_id, day_of_week, start_time, end_time, consultation_type_ids, active)
    VALUES (${item.adviserId}, ${item.dayOfWeek}, ${item.startTime}, ${item.endTime}, CAST(${JSON.stringify(item.consultationTypeIds)} AS jsonb), ${item.active})
    RETURNING id, adviser_id, day_of_week, start_time, end_time, consultation_type_ids, active, created_at, updated_at`;
  return mapBookingAvailabilityFromDb(rows[0]);
}

async function saveBookingAvailabilityBulk(input = {}) {
  const adviserId = String(input.adviserId || input.adviser_id || '').trim();
  if (!isUuid(adviserId)) throw new Error('Choose an adviser for this availability setup.');
  const days = Array.from(new Set((Array.isArray(input.days) ? input.days : [1, 2, 3, 4, 5]).map((day) => clampNumber(day, 0, 6, 1)))).sort((a, b) => a - b);
  if (!days.length) throw new Error('Choose at least one booking day.');
  const startTime = normaliseTimeText(input.startTime || input.start_time || '08:00') || '08:00';
  const endTime = normaliseTimeText(input.endTime || input.end_time || '17:00') || '17:00';
  if (minutesFromTimeText(startTime) >= minutesFromTimeText(endTime)) throw new Error('The booking start time must be before the end time.');
  const consultationTypeIds = normaliseUuidArray(input.consultationTypeIds || input.consultation_type_ids || []);
  const database = db();
  for (const day of days) {
    await database.sql`DELETE FROM adviser_booking_availability WHERE adviser_id = ${adviserId} AND day_of_week = ${day}`;
    await database.sql`
      INSERT INTO adviser_booking_availability (adviser_id, day_of_week, start_time, end_time, consultation_type_ids, active)
      VALUES (${adviserId}, ${day}, ${startTime}, ${endTime}, CAST(${JSON.stringify(consultationTypeIds)} AS jsonb), TRUE)`;
  }
}

async function deleteBookingAvailability(availabilityId) {
  if (!isUuid(availabilityId)) return;
  await db().sql`DELETE FROM adviser_booking_availability WHERE id = ${availabilityId}`;
}

async function saveBookingBlock(input = {}) {
  const item = normaliseBookingBlockInput(input);
  const database = db();
  if (!isUuid(item.adviserId)) throw new Error('Choose an adviser for this block.');
  if (!nullableDate(item.blockDate)) throw new Error('Choose a date for this block.');
  if (isUuid(item.id)) {
    const rows = await database.sql`
      UPDATE adviser_booking_blocks
         SET adviser_id = ${item.adviserId}, block_date = ${nullableDate(item.blockDate)}, start_time = ${item.startTime}, end_time = ${item.endTime}, all_day = ${item.allDay}, reason = ${item.reason}, updated_at = NOW()
       WHERE id = ${item.id}
       RETURNING id, adviser_id, block_date, start_time, end_time, all_day, reason, created_at, updated_at`;
    return mapBookingBlockFromDb(rows[0]);
  }
  const rows = await database.sql`
    INSERT INTO adviser_booking_blocks (adviser_id, block_date, start_time, end_time, all_day, reason)
    VALUES (${item.adviserId}, ${nullableDate(item.blockDate)}, ${item.startTime}, ${item.endTime}, ${item.allDay}, ${item.reason})
    RETURNING id, adviser_id, block_date, start_time, end_time, all_day, reason, created_at, updated_at`;
  return mapBookingBlockFromDb(rows[0]);
}

async function saveBookingBlockBulk(input = {}) {
  const adviserId = String(input.adviserId || input.adviser_id || '').trim();
  if (!isUuid(adviserId)) throw new Error('Choose an adviser for this blocked time.');
  const startDate = nullableDate(input.startDate || input.start_date || input.blockDate || input.block_date);
  const endDate = nullableDate(input.endDate || input.end_date || startDate);
  if (!startDate || !endDate) throw new Error('Choose a valid blocked date or date range.');
  const dates = isoDateRange(startDate, endDate, 92);
  if (!dates.length) throw new Error('The blocked date range is not valid.');
  const allDay = Boolean(input.allDay ?? input.all_day);
  const startTime = allDay ? '' : (normaliseTimeText(input.startTime || input.start_time || '09:00') || '09:00');
  const endTime = allDay ? '' : (normaliseTimeText(input.endTime || input.end_time || '17:00') || '17:00');
  if (!allDay && minutesFromTimeText(startTime) >= minutesFromTimeText(endTime)) throw new Error('The block start time must be before the end time.');
  const reason = cleanText(input.reason || '', 500);
  const database = db();
  for (const date of dates) {
    await database.sql`
      INSERT INTO adviser_booking_blocks (adviser_id, block_date, start_time, end_time, all_day, reason)
      VALUES (${adviserId}, ${date}, ${startTime}, ${endTime}, ${allDay}, ${reason})`;
  }
}

async function deleteBookingBlock(blockId) {
  if (!isUuid(blockId)) return;
  await db().sql`DELETE FROM adviser_booking_blocks WHERE id = ${blockId}`;
}

async function saveBookingLink(input = {}) {
  const item = normaliseBookingLinkInput(input);
  const database = db();
  if (!isUuid(item.adviserId)) throw new Error('Choose an adviser for this booking link.');
  if (!item.applicantEmail && !item.applicantName) throw new Error('Add an applicant name or email for this booking link.');
  if (isUuid(item.id)) {
    const rows = await database.sql`
      UPDATE consultation_booking_links
         SET intake_id = ${nullableUuid(item.intakeId)}, adviser_id = ${item.adviserId}, applicant_name = ${item.applicantName}, applicant_email = ${item.applicantEmail}, applicant_phone = ${item.applicantPhone}, allowed_type_ids = CAST(${JSON.stringify(item.allowedTypeIds)} AS jsonb), expires_at = ${nullableTimestamp(item.expiresAt)}, status = ${normaliseBookingLinkStatus(item.status)}, notes = ${item.notes}, updated_at = NOW()
       WHERE id = ${item.id}
       RETURNING id, token, intake_id, adviser_id, applicant_name, applicant_email, applicant_phone, allowed_type_ids, expires_at, status, notes, created_at, updated_at`;
    return mapBookingLinkFromDb(rows[0]);
  }
  const rows = await database.sql`
    INSERT INTO consultation_booking_links (intake_id, adviser_id, applicant_name, applicant_email, applicant_phone, allowed_type_ids, expires_at, status, notes)
    VALUES (${nullableUuid(item.intakeId)}, ${item.adviserId}, ${item.applicantName}, ${item.applicantEmail}, ${item.applicantPhone}, CAST(${JSON.stringify(item.allowedTypeIds)} AS jsonb), ${nullableTimestamp(item.expiresAt)}, ${normaliseBookingLinkStatus(item.status)}, ${item.notes})
    RETURNING id, token, intake_id, adviser_id, applicant_name, applicant_email, applicant_phone, allowed_type_ids, expires_at, status, notes, created_at, updated_at`;
  return mapBookingLinkFromDb(rows[0]);
}

async function deleteBookingLink(linkId) {
  if (!isUuid(linkId)) return;
  await db().sql`UPDATE consultation_booking_links SET status = 'Cancelled', updated_at = NOW() WHERE id = ${linkId}`;
}

async function saveConsultationBooking(input = {}) {
  const item = normaliseConsultationBookingInput(input);
  if (!isUuid(item.id)) throw new Error('A saved booking is required.');
  const rows = await db().sql`
    UPDATE consultation_bookings
       SET status = ${normaliseConsultationBookingStatus(item.status)}, notes = ${item.notes}, payment_status = ${item.paymentStatus}, updated_at = NOW()
     WHERE id = ${item.id}
     RETURNING id, booking_link_id, intake_id, adviser_id, consultation_type_id, booking_date, start_time, end_time, applicant_name, applicant_email, applicant_phone, notes, status, payment_status, created_at, updated_at`;
  return mapConsultationBookingFromDb(rows[0]);
}

async function cancelConsultationBooking(bookingId, authUser = null) {
  if (!isUuid(bookingId)) throw new Error('A saved booking is required.');
  const database = db();
  const rows = await database.sql`
    SELECT b.id, b.booking_link_id, b.intake_id, b.adviser_id, b.consultation_type_id, b.booking_date, b.start_time, b.end_time, b.applicant_name, b.applicant_email, b.applicant_phone, b.notes, b.status, b.payment_status, b.created_at, b.updated_at,
           l.token,
           a.name AS adviser_name, a.email AS adviser_email, a.phone AS adviser_phone,
           t.name AS type_name, t.duration_minutes, t.price_nzd, t.paid
      FROM consultation_bookings b
      LEFT JOIN consultation_booking_links l ON l.id = b.booking_link_id
      LEFT JOIN advisers a ON a.id = b.adviser_id
      LEFT JOIN consultation_types t ON t.id = b.consultation_type_id
     WHERE b.id = ${bookingId}
     LIMIT 1`;
  const row = rows[0];
  if (!row) throw new Error('Consultation booking not found.');
  if (row.status === 'Cancelled') return { consultationBooking: mapConsultationBookingFromDb(row), emailLogs: [] };

  const cancelledBy = authUser?.email || authUser?.user_metadata?.full_name || 'CRM adviser';
  const cancellationNote = `Cancelled by adviser in THiS CRM${cancelledBy ? ` (${cancelledBy})` : ''}.`;
  const nextNotes = [row.notes, cancellationNote].filter(Boolean).join('\n');
  const updatedRows = await database.sql`
    UPDATE consultation_bookings
       SET status = 'Cancelled', notes = ${nextNotes}, updated_at = NOW()
     WHERE id = ${row.id}
     RETURNING id, booking_link_id, intake_id, adviser_id, consultation_type_id, booking_date, start_time, end_time, applicant_name, applicant_email, applicant_phone, notes, status, payment_status, created_at, updated_at`;
  if (row.booking_link_id) {
    await database.sql`UPDATE consultation_booking_links SET status = 'Active', updated_at = NOW() WHERE id = ${row.booking_link_id}`;
  }

  const booking = mapConsultationBookingFromDb(updatedRows[0]);
  const manageUrl = row.token ? buildBookingUrl(row.token) : '';
  const consultationType = { name: row.type_name || 'Consultation' };
  const adviser = { name: row.adviser_name || 'Turner Hopkins adviser', email: row.adviser_email || '', phone: row.adviser_phone || '' };
  const emailLogs = [];
  const applicantLog = await recordConsultationCancellationEmail({ database, booking, consultationType, adviser, manageUrl, recipientKind: 'applicant', cancelledBy });
  if (applicantLog) emailLogs.push(applicantLog);
  const adviserLog = await recordConsultationCancellationEmail({ database, booking, consultationType, adviser, manageUrl, recipientKind: 'adviser', cancelledBy });
  if (adviserLog) emailLogs.push(adviserLog);
  return { consultationBooking: booking, emailLogs };
}

async function recordConsultationCancellationEmail({ database, booking, consultationType, adviser, manageUrl = '', recipientKind = 'applicant', cancelledBy = '' }) {
  const configStatus = getEmailConfigStatus();
  const toEmail = recipientKind === 'adviser' ? adviser.email : booking.applicantEmail;
  if (!isValidEmailAddress(toEmail)) return null;
  const appointmentLine = `${formatCrmBookingDate(booking.bookingDate)} at ${formatCrmBookingTime(booking.startTime)} NZ time`;
  const subject = recipientKind === 'adviser'
    ? `Consultation cancelled: ${booking.applicantName || booking.applicantEmail || 'Applicant'}`
    : 'Your Turner Hopkins consultation reservation has been cancelled';
  const bodyText = recipientKind === 'adviser'
    ? [
        'A consultation reservation has been cancelled in THiS CRM.',
        '',
        `Applicant: ${booking.applicantName || 'Not recorded'}`,
        `Email: ${booking.applicantEmail || 'Not recorded'}`,
        `Phone: ${booking.applicantPhone || 'Not recorded'}`,
        `Consultation: ${consultationType.name || 'Consultation'}`,
        `Reserved time: ${appointmentLine}`,
        cancelledBy ? `Cancelled by: ${cancelledBy}` : '',
        manageUrl ? `The original booking link has been reopened if the applicant needs to choose another time: ${manageUrl}` : '',
      ].filter(Boolean).join('\n')
    : [
        `Hi ${firstNameFromFullName(booking.applicantName) || 'there'},`,
        '',
        'Your Turner Hopkins consultation reservation has been cancelled by our team.',
        '',
        `Consultation: ${consultationType.name || 'Consultation'}`,
        `Original reserved time: ${appointmentLine}`,
        `Adviser: ${adviser.name || 'Turner Hopkins adviser'}`,
        '',
        manageUrl ? `If you still need to book a consultation, you can choose another available time using this secure link: ${manageUrl}` : 'If you still need to book a consultation, please contact your adviser directly.',
        '',
        'Kind regards,',
        'Turner Hopkins Immigration Specialists',
      ].join('\n');
  const status = configStatus.configured ? 'Sending' : 'Draft';
  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, intake_id, template_key, from_email, from_name, to_email, subject, body_text, body_html, status, sent_by)
    VALUES ('consultation_booking', ${booking.id}, ${nullableUuid(booking.intakeId)}, ${recipientKind === 'adviser' ? 'consultation_cancel_adviser' : 'consultation_cancel_applicant'}, ${configStatus.fromEmail}, ${configStatus.fromName}, ${toEmail}, ${subject}, ${bodyText}, ${textToHtml(bodyText)}, ${status}, ${cancelledBy || 'CRM adviser'})
    RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
  if (!configStatus.configured) return mapEmailLogFromDb(created);
  try {
    const config = requireMicrosoftEmailConfig();
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({ config, token, toEmail, subject, bodyText, bodyHtml: textToHtml(bodyText) });
    const [updated] = await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(updated);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const [failed] = await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(failed);
  }
}

function formatCrmBookingDate(value = '') {
  const date = parseIsoDate(value);
  if (!date) return value || '';
  return new Intl.DateTimeFormat('en-NZ', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

function formatCrmBookingTime(value = '') {
  const time = normaliseTimeText(value);
  if (!time) return value || '';
  const [hour, minute] = time.split(':').map(Number);
  const suffix = hour >= 12 ? 'pm' : 'am';
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${String(minute).padStart(2, '0')}${suffix}`;
}

function parseIsoDate(value = '') {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function normaliseConsultationTypeInput(input = {}) {
  return {
    id: String(input.id || '').trim(),
    name: cleanText(input.name || 'Consultation', 300),
    durationMinutes: clampNumber(input.durationMinutes || input.duration_minutes, 5, 240, 15),
    priceNzd: Math.max(0, Number(input.priceNzd ?? input.price_nzd ?? 0) || 0),
    paid: Boolean(input.paid),
    description: cleanText(input.description || '', 1000),
    active: input.active !== false,
    sortOrder: clampNumber(input.sortOrder || input.sort_order, 1, 999, 100),
    bufferMinutes: clampNumber(input.bufferMinutes || input.buffer_minutes, 0, 120, 15),
  };
}

function normaliseBookingAvailabilityInput(input = {}) {
  return {
    id: String(input.id || '').trim(),
    adviserId: String(input.adviserId || input.adviser_id || '').trim(),
    dayOfWeek: clampNumber(input.dayOfWeek ?? input.day_of_week, 0, 6, 1),
    startTime: normaliseTimeText(input.startTime || input.start_time || '09:00') || '09:00',
    endTime: normaliseTimeText(input.endTime || input.end_time || '17:00') || '17:00',
    consultationTypeIds: normaliseUuidArray(input.consultationTypeIds || input.consultation_type_ids || []),
    active: input.active !== false,
  };
}

function normaliseBookingBlockInput(input = {}) {
  const allDay = Boolean(input.allDay ?? input.all_day);
  return {
    id: String(input.id || '').trim(),
    adviserId: String(input.adviserId || input.adviser_id || '').trim(),
    blockDate: String(input.blockDate || input.block_date || '').trim(),
    startTime: allDay ? '' : (normaliseTimeText(input.startTime || input.start_time || '') || ''),
    endTime: allDay ? '' : (normaliseTimeText(input.endTime || input.end_time || '') || ''),
    allDay,
    reason: cleanText(input.reason || '', 500),
  };
}

function normaliseBookingLinkInput(input = {}) {
  return {
    id: String(input.id || '').trim(),
    intakeId: String(input.intakeId || input.intake_id || '').trim(),
    adviserId: String(input.adviserId || input.adviser_id || '').trim(),
    applicantName: cleanText(input.applicantName || input.applicant_name || '', 300),
    applicantEmail: cleanText(input.applicantEmail || input.applicant_email || '', 300).toLowerCase(),
    applicantPhone: cleanText(input.applicantPhone || input.applicant_phone || '', 80),
    allowedTypeIds: normaliseUuidArray(input.allowedTypeIds || input.allowed_type_ids || []),
    expiresAt: String(input.expiresAt || input.expires_at || '').trim(),
    status: normaliseBookingLinkStatus(input.status),
    notes: cleanText(input.notes || '', 1000),
  };
}

function normaliseConsultationBookingInput(input = {}) {
  return {
    id: String(input.id || '').trim(),
    status: normaliseConsultationBookingStatus(input.status),
    notes: cleanText(input.notes || '', 1200),
    paymentStatus: cleanText(input.paymentStatus || input.payment_status || 'Not required', 100),
  };
}

function cleanText(value, max = 1000) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function normaliseTimeText(value = '') {
  const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return '';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return '';
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function minutesFromTimeText(value = '00:00') {
  const time = normaliseTimeText(value) || '00:00';
  const [hour, minute] = time.split(':').map(Number);
  return (hour * 60) + minute;
}

function addIsoDays(dateIso = '', amount = 0) {
  const date = new Date(`${dateIso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + Number(amount || 0));
  return date.toISOString().slice(0, 10);
}

function isoDateRange(startDate = '', endDate = '', maxDays = 92) {
  if (!nullableDate(startDate) || !nullableDate(endDate)) return [];
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (end.getTime() < start.getTime()) return [];
  const dates = [];
  for (let cursor = new Date(start); cursor.getTime() <= end.getTime() && dates.length < maxDays; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

function normaliseUuidArray(value) {
  const array = Array.isArray(value) ? value : [];
  return array.map((item) => String(item || '').trim()).filter(isUuid);
}

function normaliseBookingLinkStatus(value = 'Active') {
  return CONSULTATION_LINK_STATUSES.includes(value) ? value : 'Active';
}

function normaliseConsultationBookingStatus(value = 'Reserved') {
  return CONSULTATION_BOOKING_STATUSES.includes(value) ? value : 'Reserved';
}

function nullableTimestamp(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function setClientStatus(clientId, status) {
  if (!isUuid(clientId)) throw new Error('Client ID is required.');
  const allowed = new Set(['Active', 'Waiting on client', 'Waiting on INZ', 'On hold', 'Closed']);
  const nextStatus = allowed.has(String(status || '')) ? String(status) : '';
  if (!nextStatus) throw new Error('A valid client status is required.');
  const rows = await db().sql`UPDATE clients SET client_status = ${nextStatus}, updated_at = NOW() WHERE id = ${clientId} RETURNING id`;
  if (!rows[0]) throw new Error('Client record not found.');
}

async function deleteClient(clientId) {
  if (!isUuid(clientId)) return;
  await db().sql`DELETE FROM clients WHERE id = ${clientId}`;
}


async function sendSeminarRegistrationEmail(registrationId, outcome = 'approve', authUser = null) {
  if (!isUuid(registrationId)) throw new Error('Seminar registration ID is required.');
  const database = db();
  const rows = await database.sql`
    SELECT r.id, r.seminar_id, r.status, r.full_name, r.date_of_birth, r.citizenship_country, r.residence_country, r.timezone, r.email, r.partnership_status, r.highest_qualification, r.current_occupation, r.work_history, r.health_character_issues, r.english_ability, r.raw_payload, r.reviewed_by, r.approved_at, r.declined_at, r.created_at, r.updated_at,
           s.title, s.seminar_date, s.seminar_time, s.timezone AS seminar_timezone, s.presenter_name, s.presenter_email, s.presenter_booking_url, s.zoom_link, s.zoom_password
      FROM seminar_registrations r
      JOIN seminars s ON s.id = r.seminar_id
     WHERE r.id = ${registrationId}
     LIMIT 1`;
  const row = rows[0];
  if (!row) throw new Error('Seminar registration not found.');
  const registration = mapSeminarRegistrationFromDb(row);
  if (registration.status === 'Archived') throw new Error('Restore this archived registration before emailing it.');
  registration.seminar = {
    id: row.seminar_id,
    title: row.title || 'Turner Hopkins immigration seminar',
    seminarDate: toDateOnly(row.seminar_date),
    seminarTime: row.seminar_time || '',
    timezone: row.seminar_timezone || 'Pacific/Auckland',
    presenterName: row.presenter_name || '',
    presenterEmail: row.presenter_email || '',
    presenterBookingUrl: row.presenter_booking_url || '',
    zoomLink: row.zoom_link || '',
    zoomPassword: row.zoom_password || '',
  };
  if (!isValidEmailAddress(registration.email)) throw new Error('This seminar registration does not have a valid email address.');
  const isDecline = String(outcome || '').toLowerCase() === 'decline';
  const fallbackDraft = buildSeminarRegistrationEmailContent(registration, isDecline ? 'decline' : 'approve');
  const config = requireMicrosoftEmailConfig();
  const sentBy = authUser?.email || authUser?.name || 'CRM adviser';
  const templateKey = isDecline ? 'seminar_decline' : 'seminar_approve';
  const timeSummary = buildSeminarTimeSummary(registration.seminar || {}, registration.timezone);
  const emailContent = await buildEmailFromTemplate(templateKey, {
    firstName: firstNameFromFullName(registration.fullName) || 'there',
    registrantFullName: registration.fullName || '',
    seminarTitle: registration.seminar?.title || 'Turner Hopkins immigration seminar',
    presenterName: registration.seminar?.presenterName || 'Turner Hopkins adviser',
    nzTime: timeSummary.nzTime || 'To be confirmed',
    localTime: timeSummary.localTime || 'To be confirmed',
    zoomLink: registration.seminar?.zoomLink || 'To be confirmed',
    zoomPassword: registration.seminar?.zoomPassword || 'To be confirmed',
  }, fallbackDraft);
  const emailDraft = { to: fallbackDraft.to, ...emailContent };

  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, template_key, from_email, from_name, to_email, subject, body_text, body_html, status, sent_by)
    VALUES ('seminar_registration', ${registration.id}, ${templateKey}, ${config.fromEmail}, ${config.fromName}, ${emailDraft.to}, ${emailDraft.subject}, ${emailDraft.bodyText}, ${emailDraft.bodyHtml}, 'Sending', ${sentBy})
    RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;

  try {
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({ config, token, toEmail: emailDraft.to, subject: emailDraft.subject, bodyText: emailDraft.bodyText, bodyHtml: emailDraft.bodyHtml });
    const nextStatus = isDecline ? 'Declined' : 'Approved';
    await database.sql`
      UPDATE seminar_registrations
         SET status = ${nextStatus}, reviewed_by = ${sentBy}, approved_at = CASE WHEN ${nextStatus} = 'Approved' THEN NOW() ELSE approved_at END, declined_at = CASE WHEN ${nextStatus} = 'Declined' THEN NOW() ELSE declined_at END, updated_at = NOW()
       WHERE id = ${registration.id}`;
    const [updated] = await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(updated);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const [failed] = await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(failed);
  }
}

function buildSeminarRegistrationEmailContent(registration = {}, outcome = 'approve') {
  const firstName = firstNameFromFullName(registration.fullName) || 'there';
  const to = String(registration.email || '').trim();
  const seminar = registration.seminar || {};
  if (outcome === 'decline') {
    const bodyText = [
      `Hi ${firstName},`,
      '',
      'Thank you for registering your interest in our upcoming seminar.',
      '',
      'After reviewing the information provided, we are not able to offer you a place in this session.',
      '',
      'We appreciate your interest and wish you all the best.',
      '',
      'Kind regards,',
    ].join('\n');
    return {
      to,
      subject: 'Turner Hopkins seminar registration',
      bodyText,
      bodyHtml: seminarEmailHtml(bodyText),
    };
  }
  const timeSummary = buildSeminarTimeSummary(seminar, registration.timezone);
  const bodyText = [
    `Hi ${firstName},`,
    '',
    'Thank you for registering for our upcoming Turner Hopkins immigration seminar.',
    '',
    'We are pleased to confirm that your registration has been approved. The seminar details are below:',
    '',
    `Seminar: ${seminar.title || 'Turner Hopkins immigration seminar'}`,
    `Presenter: ${seminar.presenterName || 'Turner Hopkins adviser'}`,
    `New Zealand time: ${timeSummary.nzTime}`,
    `Your local time: ${timeSummary.localTime}`,
    '',
    `Zoom link: ${seminar.zoomLink || 'To be confirmed'}`,
    `Zoom password: ${seminar.zoomPassword || 'To be confirmed'}`,
    '',
    'Please keep these details handy and join a few minutes before the seminar is due to start.',
    '',
    'Kind regards,',
  ].join('\n');
  return {
    to,
    subject: 'Your Turner Hopkins seminar invitation',
    bodyText,
    bodyHtml: seminarEmailHtml(bodyText),
  };
}

function seminarEmailHtml(bodyText = '') {
  const paragraphs = String(bodyText || '').split(/\n{2,}/).map((paragraph) => {
    const escaped = escapeHtml(paragraph).replace(/\n/g, '<br>');
    return `<p style="margin:0 0 10px 0; padding:0; line-height:1.3;">${linkifyHtml(escaped)}</p>`;
  }).join('');
  return `<div style="font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.3; color: #1f2933;">${paragraphs}${buildEmailSignatureSpacer(18)}</div>`;
}

function linkifyHtml(html = '') {
  return String(html).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#003736; font-weight:700;">$1</a>');
}

function firstNameFromFullName(value = '') {
  return String(value || '').trim().split(/\s+/)[0] || '';
}


function normaliseSeminarTimeInput(value = '') {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  const match = raw.match(/^(\d{1,2})(?::|\.)?(\d{2})?\s*(am|pm)?$/);
  if (!match) return /^\d{2}:\d{2}$/.test(raw) ? raw : cleanIntakeText(value, 40);
  let hour = Number(match[1]);
  const minute = Number(match[2] || '0');
  const marker = match[3] || '';
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) return cleanIntakeText(value, 40);
  if (marker === 'pm' && hour < 12) hour += 12;
  if (marker === 'am' && hour === 12) hour = 0;
  if (hour < 0 || hour > 23) return cleanIntakeText(value, 40);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function buildSeminarTimeSummary(seminar = {}, registrantTimezone = '') {
  const zone = seminar.timezone || 'Pacific/Auckland';
  const date = seminar.seminarDate || '';
  const time = normaliseSeminarTimeInput(seminar.seminarTime || '');
  if (!date || !time) return { nzTime: 'To be confirmed', localTime: 'To be confirmed' };
  const instant = zonedDateTimeToDate(date, time, zone);
  const nzTime = formatDateInZone(instant, zone, 'New Zealand time');
  const localZone = isUsableTimeZone(registrantTimezone) ? registrantTimezone : '';
  const localTime = localZone ? formatDateInZone(instant, localZone, localZone) : 'Could not be calculated from the timezone provided';
  return { nzTime, localTime };
}

function zonedDateTimeToDate(dateValue = '', timeValue = '', timeZone = 'Pacific/Auckland') {
  const [year, month, day] = String(dateValue).split('-').map((value) => Number(value));
  const [hour, minute] = String(timeValue).split(':').map((value) => Number(value));
  if (!year || !month || !day) return new Date();
  let utc = Date.UTC(year, month - 1, day, Number.isFinite(hour) ? hour : 0, Number.isFinite(minute) ? minute : 0, 0);
  for (let i = 0; i < 3; i += 1) {
    const offset = timeZoneOffsetMs(timeZone, new Date(utc));
    utc = Date.UTC(year, month - 1, day, Number.isFinite(hour) ? hour : 0, Number.isFinite(minute) ? minute : 0, 0) - offset;
  }
  return new Date(utc);
}

function timeZoneOffsetMs(timeZone, date) {
  try {
    const parts = new Intl.DateTimeFormat('en-NZ', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(date);
    const data = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
    return Date.UTC(Number(data.year), Number(data.month) - 1, Number(data.day), Number(data.hour), Number(data.minute), Number(data.second)) - date.getTime();
  } catch {
    return 0;
  }
}

function formatDateInZone(date, timeZone, label = '') {
  try {
    const formatted = new Intl.DateTimeFormat('en-NZ', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(date);
    return label && label !== timeZone ? `${formatted} (${label})` : formatted;
  } catch {
    return 'Could not be calculated from the timezone provided';
  }
}

function isUsableTimeZone(value = '') {
  try {
    if (!value) return false;
    new Intl.DateTimeFormat('en-NZ', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

async function sendTestEmail(input = {}, authUser = null) {
  const toEmail = String(input.toEmail || input.to_email || '').trim();
  const subject = String(input.subject || 'THiS CRM test email').trim() || 'THiS CRM test email';
  const bodyText = String(input.message || input.bodyText || input.body || '').trim() || 'This is a test email sent from THiS CRM.';
  const bodyHtml = cleanHtmlForTemplate(input.bodyHtml || input.body_html || '', 60000) || textToHtml(bodyText);
  const templateKey = cleanTextForTemplate(input.templateKey || input.template_key || 'test', 120) || 'test';
  if (!isValidEmailAddress(toEmail)) throw new Error('Enter a valid recipient email address.');

  const config = requireMicrosoftEmailConfig();
  const database = db();
  const sentBy = authUser?.email || authUser?.name || 'CRM adviser';
  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, template_key, from_email, from_name, to_email, subject, body_text, body_html, status, sent_by)
    VALUES ('test', ${templateKey}, ${config.fromEmail}, ${config.fromName}, ${toEmail}, ${subject}, ${bodyText}, ${bodyHtml}, 'Sending', ${sentBy})
    RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;

  try {
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({ config, token, toEmail, subject, bodyText, bodyHtml });
    const [updated] = await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(updated);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const [failed] = await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(failed);
  }
}


async function sendContactIntakeInviteEmail(input = {}, authUser = null) {
  const contact = normaliseIntakeInput(input);
  if (!isValidEmailAddress(contact.email)) throw new Error('This contact form does not have a valid email address.');

  const advisers = await db().sql`SELECT id, name, email FROM advisers ORDER BY name ASC`;
  const adviser = advisers.find((item) => String(item.id || '') === String(contact.assignedAdviserId || '')) || null;
  const adviserEmail = String(adviser?.email || '').trim();
  const ccEmail = isValidEmailAddress(adviserEmail) ? adviserEmail : '';
  const fallbackDraft = buildContactIntakeInviteEmailContent(contact);
  const config = requireMicrosoftEmailConfig();
  const database = db();
  const sentBy = authUser?.email || authUser?.name || 'CRM adviser';
  const intakeFormLink = String(process.env.PUBLIC_INTAKE_FORM_URL || 'https://www.turnerhopkinsimmigration.co.nz/assessment').trim() || 'https://www.turnerhopkinsimmigration.co.nz/assessment';
  const emailContent = await buildEmailFromTemplate('contact_intake_invite', {
    firstName: String(contact.firstName || '').trim() || 'there',
    applicantName: [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim() || contact.email || 'contact',
    assessmentFormUrl: intakeFormLink,
  }, fallbackDraft);
  const emailDraft = { to: fallbackDraft.to, ...emailContent };

  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, intake_id, template_key, from_email, from_name, to_email, cc, subject, body_text, body_html, status, sent_by)
    VALUES ('intake', ${nullableUuid(contact.id)}, ${nullableUuid(contact.id)}, 'contact_intake_invite', ${config.fromEmail}, ${config.fromName}, ${emailDraft.to}, ${ccEmail}, ${emailDraft.subject}, ${emailDraft.bodyText}, ${emailDraft.bodyHtml}, 'Sending', ${sentBy})
    RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;

  try {
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({
      config,
      token,
      toEmail: emailDraft.to,
      ccEmail,
      subject: emailDraft.subject,
      bodyText: emailDraft.bodyText,
      bodyHtml: emailDraft.bodyHtml,
    });
    const [updated] = await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(updated);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const [failed] = await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(failed);
  }
}

async function sendContactUnableToAssistEmail(input = {}, authUser = null) {
  const contact = normaliseIntakeInput(input);
  if (!isValidEmailAddress(contact.email)) throw new Error('This contact form does not have a valid email address.');

  const advisers = await db().sql`SELECT id, name, email FROM advisers ORDER BY name ASC`;
  const adviser = advisers.find((item) => String(item.id || '') === String(contact.assignedAdviserId || '')) || null;
  const adviserEmail = String(adviser?.email || '').trim();
  const ccEmail = isValidEmailAddress(adviserEmail) ? adviserEmail : '';
  const fallbackDraft = buildContactUnableToAssistEmailContent(contact);
  const config = requireMicrosoftEmailConfig();
  const database = db();
  const sentBy = authUser?.email || authUser?.name || 'CRM adviser';
  const emailContent = await buildEmailFromTemplate('contact_unable_to_assist', {
    firstName: String(contact.firstName || '').trim() || 'there',
    applicantName: [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim() || contact.email || 'contact',
  }, fallbackDraft);
  const emailDraft = { to: fallbackDraft.to, ...emailContent };

  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, intake_id, template_key, from_email, from_name, to_email, cc, subject, body_text, body_html, status, sent_by)
    VALUES ('intake', ${nullableUuid(contact.id)}, ${nullableUuid(contact.id)}, 'contact_unable_to_assist', ${config.fromEmail}, ${config.fromName}, ${emailDraft.to}, ${ccEmail}, ${emailDraft.subject}, ${emailDraft.bodyText}, ${emailDraft.bodyHtml}, 'Sending', ${sentBy})
    RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;

  try {
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({
      config,
      token,
      toEmail: emailDraft.to,
      ccEmail,
      subject: emailDraft.subject,
      bodyText: emailDraft.bodyText,
      bodyHtml: emailDraft.bodyHtml,
    });
    const [updated] = await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(updated);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const [failed] = await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(failed);
  }
}

function buildContactUnableToAssistEmailContent(contact = {}) {
  const firstName = String(contact.firstName || '').trim() || 'there';
  const to = String(contact.email || '').trim();
  const bodyText = [
    `Hi ${firstName},`,
    '',
    'Thank you for contacting Turner Hopkins Immigration Specialists and for taking the time to provide information about your circumstances.',
    '',
    'We have reviewed your enquiry. Based on the information provided, we do not believe we are able to assist you with this matter at this stage.',
    '',
    'This response is based only on the limited information included in your initial enquiry and is not a full immigration assessment or immigration advice. You may wish to seek advice from another licensed immigration adviser or lawyer if you would like your circumstances considered further.',
    '',
    'We appreciate you getting in touch and wish you all the best.',
    '',
    'Kind regards,',
  ].join('\n');

  return {
    to,
    subject: 'Your enquiry to Turner Hopkins Immigration Specialists',
    bodyText,
    bodyHtml: buildContactUnableToAssistEmailHtml(firstName),
  };
}

function buildContactUnableToAssistEmailHtml(firstName = 'there') {
  const p = (text, marginBottom = 10) => `<p style="margin:0 0 ${marginBottom}px 0; padding:0; line-height:1.3; mso-margin-top-alt:0; mso-margin-bottom-alt:${marginBottom}px;">${escapeHtml(text)}</p>`;
  return `<div style="font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.3; color: #1f2933;">
${p(`Hi ${firstName},`, 10)}
${p('Thank you for contacting Turner Hopkins Immigration Specialists and for taking the time to provide information about your circumstances.', 10)}
${p('We have reviewed your enquiry. Based on the information provided, we do not believe we are able to assist you with this matter at this stage.', 10)}
${p('This response is based only on the limited information included in your initial enquiry and is not a full immigration assessment or immigration advice. You may wish to seek advice from another licensed immigration adviser or lawyer if you would like your circumstances considered further.', 10)}
${p('We appreciate you getting in touch and wish you all the best.', 10)}
${p('Kind regards,', 0)}
${buildEmailSignatureSpacer(18)}
</div>`;
}

function buildContactIntakeInviteEmailContent(contact = {}) {
  const firstName = String(contact.firstName || '').trim() || 'there';
  const to = String(contact.email || '').trim();
  const intakeFormLink = String(process.env.PUBLIC_INTAKE_FORM_URL || '').trim()
    || 'https://www.turnerhopkinsimmigration.co.nz/assessment';
  const bodyText = [
    `Hi ${firstName},`,
    '',
    'Thank you for contacting Turner Hopkins Immigration Specialists.',
    '',
    'Based on the information you have sent through, the best next step is for you to complete our full immigration assessment form. This gives us the details we need to properly consider your circumstances and identify the most suitable visa pathway.',
    '',
    `You can complete the assessment form here: ${intakeFormLink}`,
    '',
    'Once we receive your completed form, one of our team will review the information and come back to you about the next steps.',
    '',
    'Please include as much detail as you can, especially around your current visa situation, immigration goal, employment, qualifications, partnership/family circumstances, and any health or character matters that may be relevant.',
    '',
    'Kind regards,',
  ].join('\n');

  return {
    to,
    subject: 'Next step: please complete our full immigration assessment form',
    bodyText,
    bodyHtml: buildContactIntakeInviteEmailHtml(firstName, intakeFormLink),
  };
}

function buildContactIntakeInviteEmailHtml(firstName = 'there', intakeFormLink = '') {
  const p = (text, marginBottom = 10) => `<p style="margin:0 0 ${marginBottom}px 0; padding:0; line-height:1.3; mso-margin-top-alt:0; mso-margin-bottom-alt:${marginBottom}px;">${escapeHtml(text)}</p>`;
  const safeLink = escapeHtml(intakeFormLink);
  return `<div style="font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.3; color: #1f2933;">
${p(`Hi ${firstName},`, 10)}
${p('Thank you for contacting Turner Hopkins Immigration Specialists.', 10)}
${p('Based on the information you have sent through, the best next step is for you to complete our full immigration assessment form. This gives us the details we need to properly consider your circumstances and identify the most suitable visa pathway.', 10)}
<p style="margin:0 0 10px 0; padding:0; line-height:1.3; mso-margin-top-alt:0; mso-margin-bottom-alt:10px;">You can complete the assessment form here:<br><a href="${safeLink}" style="color:#003736; font-weight:700;">${safeLink}</a></p>
${p('Once we receive your completed form, one of our team will review the information and come back to you about the next steps.', 10)}
${p('Please include as much detail as you can, especially around your current visa situation, immigration goal, employment, qualifications, partnership/family circumstances, and any health or character matters that may be relevant.', 10)}
${p('Kind regards,', 0)}
${buildEmailSignatureSpacer(18)}
</div>`;
}

async function sendIntakeCvRequestEmail(input = {}, authUser = null) {
  const intake = normaliseIntakeInput(input);
  if (!isValidEmailAddress(intake.email)) throw new Error('This intake record does not have a valid applicant email address.');

  const payload = parseJsonObject(intake.rawPayload || intake.raw_payload || {});
  const applicantUpload = payload?.intakeUploads?.applicantCv || payload.applicantCv || null;
  const partnerUpload = payload?.intakeUploads?.partnerCv || payload.partnerCv || null;
  const applicantMissing = !String(applicantUpload?.fileName || '').trim();
  const partnerMissing = String(payload.hasPartner || '').toLowerCase() === 'yes' && !String(partnerUpload?.fileName || '').trim();
  if (!applicantMissing && !partnerMissing) throw new Error('The intake record already contains the expected CV documents.');

  const advisers = await db().sql`SELECT id, name, email FROM advisers ORDER BY name ASC`;
  const adviser = advisers.find((item) => String(item.id || '') === String(intake.assignedAdviserId || '')) || null;
  const adviserEmail = String(adviser?.email || '').trim();
  if (!adviser || !isValidEmailAddress(adviserEmail)) throw new Error('Assign an adviser with a valid email address before requesting a CV.');

  const requestedDocuments = applicantMissing && partnerMissing
    ? 'your current CV and your partner’s current CV'
    : applicantMissing
      ? 'your current CV'
      : 'your partner’s current CV';
  const fallbackDraft = buildIntakeCvRequestEmailContent(intake, adviser, requestedDocuments);
  const config = requireMicrosoftEmailConfig();
  const database = db();
  const sentBy = authUser?.email || authUser?.name || 'CRM adviser';
  const applicantName = [intake.firstName, intake.lastName].filter(Boolean).join(' ').trim() || intake.email || 'applicant';
  const emailContent = await buildEmailFromTemplate('intake_cv_request', {
    firstName: String(intake.firstName || '').trim() || 'there',
    applicantName,
    requestedDocuments,
    adviserName: adviser.name || 'your assigned adviser',
    adviserEmail,
  }, fallbackDraft);
  const emailDraft = { to: fallbackDraft.to, ...emailContent };

  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, intake_id, template_key, from_email, from_name, to_email, cc, subject, body_text, body_html, status, sent_by)
    VALUES ('intake', ${nullableUuid(intake.id)}, ${nullableUuid(intake.id)}, 'intake_cv_request', ${config.fromEmail}, ${config.fromName}, ${emailDraft.to}, ${adviserEmail}, ${emailDraft.subject}, ${emailDraft.bodyText}, ${emailDraft.bodyHtml}, 'Sending', ${sentBy})
    RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;

  try {
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({
      config,
      token,
      toEmail: emailDraft.to,
      ccEmail: adviserEmail,
      replyToEmail: adviserEmail,
      subject: emailDraft.subject,
      bodyText: emailDraft.bodyText,
      bodyHtml: emailDraft.bodyHtml,
    });
    const [updated] = await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(updated);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const [failed] = await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(failed);
  }
}

function buildIntakeCvRequestEmailContent(intake = {}, adviser = {}, requestedDocuments = 'your current CV') {
  const firstName = String(intake.firstName || '').trim() || 'there';
  const adviserName = String(adviser.name || '').trim() || 'your assigned adviser';
  const adviserEmail = String(adviser.email || '').trim();
  const bodyText = [
    `Dear ${firstName},`,
    '',
    'Thank you for completing the Turner Hopkins assessment questionnaire.',
    '',
    `To help ${adviserName} review your circumstances, please reply to this email with ${requestedDocuments} attached. A current CV should include your recent employment history, key duties, qualifications and relevant experience.`,
    '',
    `Your reply will be directed to ${adviserName} at ${adviserEmail}. PDF or Word format is preferred.`,
    '',
    'Once the document is received, we can continue reviewing the information you have provided.',
    '',
    'Kind regards,',
  ].join('\n');
  return {
    to: String(intake.email || '').trim(),
    subject: `Please send us ${requestedDocuments} for your assessment`,
    bodyText,
    bodyHtml: editableTemplateEmailHtml(bodyText),
  };
}


async function sendIntakeResultsToAdviser(input = {}, summaryInput = {}, authUser = null) {
  const intake = normaliseIntakeInput(input);
  if (!isUuid(intake.id)) throw new Error('Save the intake record before emailing its results.');
  if (!isUuid(intake.assignedAdviserId)) throw new Error('Assign an adviser before emailing the intake results.');

  const advisers = await db().sql`SELECT id, name, email FROM advisers WHERE id = ${intake.assignedAdviserId} LIMIT 1`;
  const adviser = advisers[0] || null;
  const adviserEmail = String(adviser?.email || '').trim();
  if (!isValidEmailAddress(adviserEmail)) throw new Error('The assigned adviser does not have a valid email address recorded.');

  const applicantName = [intake.firstName, intake.lastName].filter(Boolean).join(' ').trim() || intake.email || 'Unnamed intake';
  const summaryText = cleanTextForTemplate(summaryInput.bodyText || summaryInput.summary || '', 150000).trim();
  const summaryHtml = cleanHtmlForTemplate(summaryInput.bodyHtml || '', 180000);
  if (!summaryText && !summaryHtml) throw new Error('The intake results could not be prepared for email.');

  const config = requireMicrosoftEmailConfig();
  const sentBy = authUser?.email || authUser?.name || 'CRM adviser';
  const crmUrl = `${String(process.env.URL || process.env.DEPLOY_URL || '').replace(/\/$/, '') || 'https://thisvisacrm.netlify.app'}/`;
  const fallback = {
    subject: `Intake results - ${applicantName}`,
    bodyText: `Hi ${String(adviser.name || '').split(/\s+/)[0] || 'there'},\n\nA copy of the current intake results for ${applicantName} is included below for ease of reference.\n\n${summaryText}\n\nThe live CRM record remains the authoritative version: ${crmUrl}`,
    bodyHtml: `<p>Hi ${escapeHtml(String(adviser.name || '').split(/\s+/)[0] || 'there')},</p><p>A copy of the current intake results for <strong>${escapeHtml(applicantName)}</strong> is included below for ease of reference.</p>${summaryHtml || textToHtml(summaryText)}<p>The live CRM record remains the authoritative version: <a href="${escapeHtml(crmUrl)}">Open THiS CRM</a></p>`,
  };
  const emailContent = await buildEmailFromTemplate('intake_results_to_adviser', {
    adviserFirstName: String(adviser.name || '').trim().split(/\s+/)[0] || 'there',
    adviserName: adviser.name || 'Assigned adviser',
    applicantName,
    applicantEmail: intake.email || 'Not recorded',
    applicantPhone: intake.phone || 'Not recorded',
    intakeStatus: intake.status || 'Not recorded',
    summary: summaryText || stripHtmlToText(summaryHtml),
    summaryHtml: summaryHtml || textToHtml(summaryText),
    crmUrl,
  }, fallback);
  const emailDraft = { to: adviserEmail, ...emailContent };
  const database = db();
  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, intake_id, template_key, from_email, from_name, to_email, subject, body_text, body_html, status, sent_by)
    VALUES ('intake', ${nullableUuid(intake.id)}, ${nullableUuid(intake.id)}, 'intake_results_to_adviser', ${config.fromEmail}, ${config.fromName}, ${emailDraft.to}, ${emailDraft.subject}, ${emailDraft.bodyText}, ${emailDraft.bodyHtml}, 'Sending', ${sentBy})
    RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;

  try {
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({
      config,
      token,
      toEmail: emailDraft.to,
      subject: emailDraft.subject,
      bodyText: emailDraft.bodyText,
      bodyHtml: emailDraft.bodyHtml,
    });
    const [updated] = await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(updated);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const [failed] = await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(failed);
  }
}

async function sendIntakeOutcomeEmail(input = {}, outcome = 'approve', authUser = null, approvalEmail = null) {
  const editedApproval = outcome === 'approve' && approvalEmail ? validateApprovalEdit(approvalEmail) : null;
  const intake = normaliseIntakeInput(input);
  if (!isValidEmailAddress(intake.email)) throw new Error('This intake record does not have a valid applicant email address.');

  const advisers = await db().sql`SELECT id, name, email FROM advisers ORDER BY name ASC`;
  const adviser = advisers.find((item) => String(item.id || '') === String(intake.assignedAdviserId || '')) || null;
  const adviserEmail = String(adviser?.email || '').trim();
  const database = db();
  if (editedApproval) {
    if (!isUuid(intake.id) || !isUuid(adviser?.id) || !isValidEmailAddress(adviserEmail) || !intake.recommendedPathway) throw Error('Choose a saved assessment, recommended pathway and assigned adviser with an email address.');
    const updated = await database.sql`UPDATE intake_enquiries SET recommended_pathway=${intake.recommendedPathway}, assigned_adviser_id=${adviser.id}, updated_at=NOW() WHERE id=${intake.id} RETURNING id`;
    if (!updated.length) throw Error('Assessment no longer exists. Refresh before sending.');
  }
  const bookingLink = outcome === 'decline' ? null : await createBookingLinkForIntakeEmail(intake, adviser, database);
  const bookingLinkUrl = bookingLink?.bookingUrl || '';
  const fallbackDraft = buildIntakeOutcomeEmailContent(intake, adviser, outcome, bookingLinkUrl);
  const config = requireMicrosoftEmailConfig();
  const sentBy = authUser?.email || authUser?.name || 'CRM adviser';
  const templateKey = outcome === 'decline' ? 'intake_decline' : 'intake_approve';
  const ccEmail = isValidEmailAddress(adviserEmail) ? adviserEmail : '';
  const applicantName = [intake.firstName, intake.lastName].filter(Boolean).join(' ').trim() || 'your enquiry';
  const emailContent = await buildEmailFromTemplate(templateKey, {
    firstName: String(intake.firstName || '').trim() || 'there',
    applicantName,
    allocatedTo: isValidEmailAddress(adviserEmail) ? adviserEmail : '[Allocated To]',
    bookingLink: bookingLinkUrl || '[Booking link]',
    adviserEmail: isValidEmailAddress(adviserEmail) ? adviserEmail : '',
  }, fallbackDraft);
  const reviewedContent = editedApproval ? { ...editedApproval, bodyHtml: editableTemplateEmailHtml(editedApproval.bodyText) } : emailContent;
  const finalEmailContent = outcome === 'decline' ? reviewedContent : ensureBookingLinkInEmailContent(reviewedContent, bookingLinkUrl, adviserEmail);
  const emailDraft = { to: fallbackDraft.to, ...finalEmailContent };

  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, intake_id, template_key, from_email, from_name, to_email, cc, subject, body_text, body_html, status, sent_by)
    VALUES ('intake', ${nullableUuid(intake.id)}, ${nullableUuid(intake.id)}, ${templateKey}, ${config.fromEmail}, ${config.fromName}, ${emailDraft.to}, ${ccEmail}, ${emailDraft.subject}, ${emailDraft.bodyText}, ${emailDraft.bodyHtml}, 'Sending', ${sentBy})
    RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;

  try {
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({
      config,
      token,
      toEmail: emailDraft.to,
      ccEmail,
      subject: emailDraft.subject,
      bodyText: emailDraft.bodyText,
      bodyHtml: emailDraft.bodyHtml,
    });
    const [updated] = await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(updated);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const [failed] = await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(failed);
  }
}

async function createBookingLinkForIntakeEmail(intake = {}, adviser = null, database = db()) {
  if (!isUuid(intake.id) || !isUuid(adviser?.id)) return null;
  const applicantName = [intake.firstName, intake.lastName].filter(Boolean).join(' ').trim() || intake.email || 'Applicant';
  const applicantEmail = String(intake.email || '').trim().toLowerCase();
  if (!isValidEmailAddress(applicantEmail)) return null;
  await database.sql`
    UPDATE consultation_booking_links
       SET status = 'Cancelled', updated_at = NOW()
     WHERE intake_id = ${intake.id} AND status = 'Active'`;
  const expiresAt = new Date(Date.now() + (45 * 24 * 60 * 60 * 1000)).toISOString();
  const link = await saveBookingLink({
    intakeId: intake.id,
    adviserId: adviser.id,
    applicantName,
    applicantEmail,
    applicantPhone: intake.phone || '',
    allowedTypeIds: [],
    expiresAt,
    status: 'Active',
    notes: 'Created automatically when the assessment approval email was sent.',
  });
  return link;
}

function ensureBookingLinkInEmailContent(emailContent = {}, bookingLink = '', adviserEmail = '') {
  const url = String(bookingLink || '').trim();
  if (!url) return emailContent;
  const consultantEmail = String(adviserEmail || '').trim();
  const bodyText = String(emailContent.bodyText || '');
  const bodyHtml = String(emailContent.bodyHtml || '');
  const consultantLine = consultantEmail ? `\nIf you would prefer to email the consultant directly first, you can contact ${consultantEmail}.` : '';
  const appendText = `\n\nBook your consultation here: ${url}${consultantLine}`;
  let textWithLink = bodyText.includes(url) ? bodyText : `${bodyText}${appendText}`.trim();
  if (consultantEmail && !textWithLink.includes(consultantEmail)) {
    textWithLink = `${textWithLink}\n\nIf you would prefer to email the consultant directly first, you can contact ${consultantEmail}.`.trim();
  }
  const htmlWithLink = bodyHtml || editableTemplateEmailHtml(textWithLink);
  return {
    ...emailContent,
    bodyText: textWithLink,
    bodyHtml: replaceBookingLinkWithButton(htmlWithLink, url, consultantEmail),
  };
}

function buildConsultantEmailFallbackHtml(adviserEmail = '') {
  const safeEmail = escapeHtml(String(adviserEmail || '').trim());
  if (!safeEmail) return '';
  return `<p style="margin:0 0 12px 0; padding:0; font-size:10pt; line-height:1.35; color:#1f2933; mso-margin-top-alt:0; mso-margin-bottom-alt:12px;">If you would prefer to email the consultant directly first, you can contact <a href="mailto:${safeEmail}" style="color:#003736; font-weight:700; text-decoration:underline;">${safeEmail}</a>.</p>`;
}

function replaceBookingLinkWithButton(bodyHtml = '', bookingLink = '', adviserEmail = '') {
  const safeUrl = escapeHtml(String(bookingLink || '').trim());
  const safeEmail = escapeHtml(String(adviserEmail || '').trim());
  if (!safeUrl) return bodyHtml;
  const consultantHtml = buildConsultantEmailFallbackHtml(adviserEmail);
  const buttonBlock = `<p style="margin:0 0 8px 0; padding:0; line-height:1.35;">If you wish to move ahead, you can book a consultation using the secure button below.</p><p style="margin:0 0 12px 0; padding:0;"><a href="${safeUrl}" style="display:inline-block; background:#003736; color:#ffffff; text-decoration:none; font-weight:700; padding:11px 18px; border-radius:10px;">Book a consultation</a></p><p style="margin:0 0 10px 0; padding:0; font-size:9pt; line-height:1.3; color:#52627a;">If the booking button does not open, please copy and paste this secure booking link into your browser:<br><a href="${safeUrl}" style="color:#003736; font-weight:700; word-break:break-all;">${safeUrl}</a></p>${consultantHtml}`;
  let html = String(bodyHtml || '');
  if (html.includes('>Book a consultation</a>') && html.includes(safeUrl)) {
    if (consultantHtml && safeEmail && !html.includes(`mailto:${safeEmail}`) && !html.includes(safeEmail)) {
      return html.replace(/<\/div>\s*$/i, `${consultantHtml}</div>`);
    }
    return html;
  }
  const escapedPattern = escapeRegExp(safeUrl);
  const anchorPattern = new RegExp(`<a[^>]+href=["']${escapedPattern}["'][^>]*>${escapedPattern}<\\/a>`, 'i');
  if (anchorPattern.test(html)) return html.replace(anchorPattern, buttonBlock);
  if (html.includes(safeUrl)) return html.replace(safeUrl, buttonBlock);
  return html.replace(/<\/div>\s*$/i, `${buttonBlock}</div>`);
}

function escapeRegExp(value = '') {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildIntakeOutcomeEmailContent(intake = {}, adviser = null, outcome = 'approve', bookingLink = '') {
  const applicantName = [intake.firstName, intake.lastName].filter(Boolean).join(' ').trim() || 'your enquiry';
  const firstName = String(intake.firstName || '').trim() || 'there';
  const adviserEmail = String(adviser?.email || '').trim();
  const allocatedTo = isValidEmailAddress(adviserEmail) ? adviserEmail : '[Allocated To]';
  const safeBookingLink = String(bookingLink || '').trim();
  const to = String(intake.email || '').trim();

  if (outcome === 'decline') {
    const bodyLines = [
      `Hello ${firstName},`,
      '',
      'Thank you for completing the Turner Hopkins assessment questionnaire.',
      '',
      'We have reviewed the information you provided. Based on the details supplied, it does not look like we are the right fit to assist with an immigration pathway at this stage.',
      '',
      'This is a preliminary response based on the questionnaire only, not a full immigration assessment. If your circumstances change, or if there is important information you think has not been captured, you are welcome to reply with those details and we can reconsider whether a consultation would be useful.',
    ];
    const bodyText = bodyLines.join('\n');
    return {
      to,
      subject: `Turner Hopkins assessment questionnaire - ${applicantName}`,
      bodyText,
      bodyHtml: compactEmailHtml(bodyText),
    };
  }

  const bodyText = [
    `Dear ${firstName},`,
    '',
    'Thank you for completing our online assessment questionnaire, which we have now received and reviewed, along with your CV and attachments.',
    '',
    'It does appear, based on the information you have provided, that there is potentially a pathway available to you under one of our skilled migrant pathways, however this would be dependent on several things including the following:',
    '',
    '•\tA review of your information to explore the various details including your skills and experience and the need for those to be assessed here in NZ, your employability and potential earnings as well as your personal data and health and character details.',
    '•\tEstablishing the timelines involved and how each step fits together - this includes discussing, the documentation required, the criteria you need to meet and a road map as to how all of these steps will fit together.',
    '•\tDiscussing the process to secure an offer of skilled employment in New Zealand to qualify under one of our various skilled migration pathways (most application pathways are dependent on being able to secure the right kind of employment in New Zealand)',
    '',
    '',
    'For us to be able to outline this process in detail, including the steps mentioned above, as well as being able to establish the right strategy for you, we would need to book you in for a one-to-one consultation.',
    '',
    'This consultation process will allow us to work through your information in greater detail, ask some additional questions and then outline a clear pathway for you and your family (if applicable) to make the move. It also gives you an opportunity to ask questions of me and for us to explore the process together, so you can make an informed decision as to whether to proceed further.',
    '',
    'We have two options available for the consultation process:',
    '',
    '•\tA brief 15-minute overview (at no charge) of the process via Teams or Zoom, which will give you a very basic summary as to your eligibility. We stick to a very strict 15-minute timeframe for these discussions.',
    '•\tA more detailed assessment over Teams or Zoom, usually lasting for at least an hour, during which we map out the process for you and explain the various steps, costs and timelines. This assessment comes with a charge of NZD$400.00, which can be paid online.',
    '',
    '',
    'Moving to another country is a complex process, particularly in the current environment as the demand for Visas and opportunities in New Zealand continues to increase. If you are seriously considering the move, then having a well laid out plan is vital.',
    safeBookingLink ? `If you wish to move ahead, you can book a consultation here: ${safeBookingLink}` : `If you wish to move ahead with this assessment, please email us directly: ${allocatedTo} (do not reply to this email) and indicate which assessment option you would prefer to take.`,
    safeBookingLink && allocatedTo ? `If you would prefer to email the consultant directly first, you can contact ${allocatedTo}.` : '',
    '',
    'We look forward to hearing from you.',
  ].join('\n');

  return {
    to,
    subject: `Turner Hopkins assessment questionnaire - next steps for ${applicantName}`,
    bodyText,
    bodyHtml: buildApprovalEmailHtml(firstName, allocatedTo, safeBookingLink),
  };
}

function buildEmailSignatureSpacer(height = 22) {
  return `<div style="height:${height}px; line-height:${height}px; font-size:${height}px; mso-line-height-rule:exactly;">&nbsp;</div>`;
}

function compactEmailHtml(bodyText = '') {
  const paragraphs = String(bodyText || '').split(/\n{2,}/).filter((paragraph) => paragraph.trim());
  return `<div style="font-family: Aptos, Arial, sans-serif; font-size: 11pt; line-height: 1.3; color: #1f2933;">
${paragraphs
  .map((paragraph) => `<p style="margin: 0 0 10px 0; padding: 0; line-height: 1.3; mso-margin-top-alt: 0; mso-margin-bottom-alt: 10px;">${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
  .join('\n')}
${buildEmailSignatureSpacer(22)}
</div>`;
}

function buildApprovalEmailHtml(firstName = 'there', allocatedTo = '[Allocated To]', bookingLink = '') {
  const p = (text, marginBottom = 10) => `<p style="margin:0 0 ${marginBottom}px 0; padding:0; line-height:1.3; mso-margin-top-alt:0; mso-margin-bottom-alt:${marginBottom}px;">${escapeHtml(text)}</p>`;
  const gap = (height = 8) => `<div style="height:${height}px; line-height:${height}px; font-size:${height}px; mso-line-height-rule:exactly;">&nbsp;</div>`;
  const li = (text) => `<li style="margin:0 0 6px 0; padding:0 0 0 2px; line-height:1.3;">${escapeHtml(text)}</li>`;
  const safeBookingLink = escapeHtml(String(bookingLink || '').trim());
  return `<div style="font-family: Aptos, Arial, sans-serif; font-size: 11pt; line-height: 1.3; color: #1f2933;">
${p(`Dear ${firstName},`, 10)}
${p('Thank you for completing our online assessment questionnaire, which we have now received and reviewed, along with your CV and attachments.', 10)}
${p('It does appear, based on the information you have provided, that there is potentially a pathway available to you under one of our skilled migrant pathways, however this would be dependent on several things including the following:', 8)}
<ul style="margin:0 0 16px 20px; padding:0; line-height:1.3;">
${li('A review of your information to explore the various details including your skills and experience and the need for those to be assessed here in NZ, your employability and potential earnings as well as your personal data and health and character details.')}
${li('Establishing the timelines involved and how each step fits together - this includes discussing, the documentation required, the criteria you need to meet and a road map as to how all of these steps will fit together.')}
${li('Discussing the process to secure an offer of skilled employment in New Zealand to qualify under one of our various skilled migration pathways (most application pathways are dependent on being able to secure the right kind of employment in New Zealand)')}
</ul>
${gap(6)}
${p('For us to be able to outline this process in detail, including the steps mentioned above, as well as being able to establish the right strategy for you, we would need to book you in for a one-to-one consultation.', 10)}
${p('This consultation process will allow us to work through your information in greater detail, ask some additional questions and then outline a clear pathway for you and your family (if applicable) to make the move. It also gives you an opportunity to ask questions of me and for us to explore the process together, so you can make an informed decision as to whether to proceed further.', 10)}
${p('We have two options available for the consultation process:', 8)}
<ul style="margin:0 0 16px 20px; padding:0; line-height:1.3;">
${li('A brief 15-minute overview (at no charge) of the process via Teams or Zoom, which will give you a very basic summary as to your eligibility. We stick to a very strict 15-minute timeframe for these discussions.')}
${li('A more detailed assessment over Teams or Zoom, usually lasting for at least an hour, during which we map out the process for you and explain the various steps, costs and timelines. This assessment comes with a charge of NZD$400.00, which can be paid online.')}
</ul>
${gap(6)}
${p('Moving to another country is a complex process, particularly in the current environment as the demand for Visas and opportunities in New Zealand continues to increase. If you are seriously considering the move, then having a well laid out plan is vital.', 10)}
${safeBookingLink ? `<p style="margin:0 0 8px 0; padding:0; line-height:1.35; mso-margin-top-alt:0; mso-margin-bottom-alt:8px;">If you wish to move ahead, you can book a consultation using the secure button below.</p><p style="margin:0 0 12px 0; padding:0;"><a href="${safeBookingLink}" style="display:inline-block; background:#003736; color:#ffffff; text-decoration:none; font-weight:700; padding:11px 18px; border-radius:10px;">Book a consultation</a></p><p style="margin:0 0 10px 0; padding:0; font-size:9pt; line-height:1.3; color:#52627a; mso-margin-top-alt:0; mso-margin-bottom-alt:10px;">If the booking button does not open, please copy and paste this secure booking link into your browser:<br><a href="${safeBookingLink}" style="color:#003736; font-weight:700; word-break:break-all;">${safeBookingLink}</a></p>${buildConsultantEmailFallbackHtml(allocatedTo)}` : p(`If you wish to move ahead with this assessment, please email us directly: ${allocatedTo} (do not reply to this email) and indicate which assessment option you would prefer to take.`, 10)}
${p('We look forward to hearing from you.', 0)}
${buildEmailSignatureSpacer(24)}
</div>`;
}

async function sendPortalAccessEmail(client = {}, accessCode = '', authUser = null) {
  const portalEmail = String(client.portalEmail || client.email || '').trim();
  if (!isValidEmailAddress(portalEmail)) throw new Error('Client portal email is not valid.');
  if (!String(accessCode || '').trim()) throw new Error('A new portal access code is required before sending portal access details.');

  const config = requireMicrosoftEmailConfig();
  const database = db();
  await pruneOldEmailNotifications(database);
  const sentBy = authUser?.email || authUser?.name || 'CRM adviser';
  const firstName = String(client.firstName || '').trim() || 'there';
  const baseUrl = String(process.env.URL || process.env.DEPLOY_URL || '').replace(/\/$/, '') || 'https://this-crm.netlify.app';
  const portalLink = `${baseUrl}/portal`;
  const fallback = {
    subject: 'Your Turner Hopkins client portal access',
    bodyText: [
      `Dear ${firstName},`,
      '',
      'We have set up your Turner Hopkins client portal so you can view the latest information we have published about your application progress.',
      '',
      `Portal link: ${portalLink}`,
      `Login email / username: ${portalEmail}`,
      `Access code: ${accessCode}`,
      '',
      'The portal is a secure, read-only space where you can check application updates, view documents we have made available to you, and send notes or questions to your adviser.',
      '',
      'We will continue to contact you by email as usual when we need anything further.',
    ].join('\n'),
  };
  const emailDraft = await buildEmailFromTemplate('portal_access', { firstName, portalLink, portalEmail, accessCode }, fallback);

  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, client_id, template_key, from_email, from_name, to_email, subject, body_text, body_html, status, sent_by)
    VALUES ('client', ${nullableUuid(client.id)}, ${nullableUuid(client.id)}, 'portal_access', ${config.fromEmail}, ${config.fromName}, ${portalEmail}, ${emailDraft.subject}, ${emailDraft.bodyText}, ${emailDraft.bodyHtml}, 'Sending', ${sentBy})
    RETURNING id`;

  try {
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({ config, token, toEmail: portalEmail, subject: emailDraft.subject, bodyText: emailDraft.bodyText, bodyHtml: emailDraft.bodyHtml });
    const [updated] = await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(updated);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const [failed] = await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}
       RETURNING id, template_key, from_email, from_name, to_email, cc, bcc, subject, body_text, body_html, status, sent_by, sent_at, failed_at, failure_message, created_at`;
    return mapEmailLogFromDb(failed);
  }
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
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error_description || payload.error || `Microsoft token request failed with status ${response.status}`);
  }
  return payload.access_token;
}

async function sendMicrosoftGraphEmail({ config, token, toEmail, ccEmail = '', bccEmail = '', replyToEmail = '', subject, bodyText, bodyHtml }) {
  const endpoint = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.fromEmail)}/sendMail`;
  const toRecipients = normaliseEmailRecipientList(toEmail);
  const ccRecipients = normaliseEmailRecipientList(ccEmail);
  const bccRecipients = normaliseEmailRecipientList(bccEmail);
  const replyToRecipients = normaliseEmailRecipientList(replyToEmail);
  if (!toRecipients.length) throw new Error('At least one valid email recipient is required.');
  const message = {
    subject,
    body: {
      contentType: 'HTML',
      content: bodyHtml || textToHtml(bodyText),
    },
    toRecipients,
  };
  if (ccRecipients.length) message.ccRecipients = ccRecipients;
  if (bccRecipients.length) message.bccRecipients = bccRecipients;
  if (replyToRecipients.length) message.replyTo = replyToRecipients;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      prefer: 'outlook.timezone="Pacific/Auckland"',
    },
    body: JSON.stringify({
      message,
      saveToSentItems: true,
    }),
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
    .filter((address) => isValidEmailAddress(address))
    .map((address) => ({ emailAddress: { address } }));
}

function textToHtml(value = '') {
  return String(value || '')
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('');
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

async function seedSampleData() {
  const database = db();
  const countRows = await database.sql`SELECT COUNT(*)::int AS count FROM advisers`;
  if (Number(countRows[0]?.count || 0) > 0) return;

  const poolClient = await database.pool.connect();
  try {
    await poolClient.query('BEGIN');

    const paul = await insertAdviser(poolClient, ['Paul Janssen', 'General Manager / LIA', 'paul.janssen@turnerhopkins.co.nz', '', '200800705', true]);
    const sejoo = await insertAdviser(poolClient, ['Sejoo Han', 'Licensed Immigration Adviser', '', '', '', true]);
    const nadia = await insertAdviser(poolClient, ['Nadia', 'Licensed Immigration Adviser', '', '', '', true]);

    await insertSeedClient(poolClient, {
      firstName: 'Aroha', lastName: 'Singh', email: 'aroha@example.com', phone: '+64 21 000 000', nationality: 'India', dateOfBirth: '1988-04-14', location: 'Auckland', familyMembers: [{ relationship: 'Spouse/Partner', name: 'Ravi Singh', nationality: 'India', dateOfBirth: '1986-09-03' }, { relationship: 'Child', name: 'Maya Singh', nationality: 'India', dateOfBirth: '2017-02-20' }], matterName: '', caseStrategy: 'AEWV renewal strategy: confirm employer accreditation and job details, check current visa expiry, gather updated employment and identity documents, and file before the agreed deadline.', caseType: 'AEWV Only', primaryAdviserId: paul, backupAdviserId: sejoo, priority: 'High', clientStatus: 'Active', nextAction: 'Draft application and send document gaps to client.', nextActionDue: daysFromNow(2), notes: 'Employer has provided supplementary information. Check INZ form version before filing.',
      appliedStageIds: ['instruction-sent', 'documentation-gathering', 'work-visa-ready'], completedStageIds: ['instruction-sent', 'documentation-gathering'],
      deadlines: [{ type: 'Visa Expiry Date', date: daysFromNow(42), note: 'Current AEWV expires.' }, { type: 'Filing Deadline Date', date: daysFromNow(9), note: 'Target filing date.' }, { type: 'Medical Expiry Date', date: daysFromNow(80), note: 'Check if new medical required.' }],
      billing: [{ milestone: 'Deposit', dueDate: daysFromNow(-8), amount: 1200, status: 'Invoiced', invoiceNo: 'INV-1042', triggerType: 'Date' }, { milestone: 'Work visa ready billing', dueDate: '', amount: 1800, status: 'WIP', invoiceNo: '', triggerType: 'Milestone', stageKey: 'work-visa-ready' }],
    });

    await insertSeedClient(poolClient, {
      firstName: 'Megan', lastName: 'Blake', email: 'megan@example.com', phone: '+64 27 000 000', nationality: 'United Kingdom', dateOfBirth: '1991-11-06', location: 'Christchurch', familyMembers: [{ relationship: 'Spouse/Partner', name: 'Daniel Blake', nationality: 'New Zealand', dateOfBirth: '1989-03-18' }], matterName: '', caseStrategy: 'Partnership strategy: assess relationship evidence, identify any gaps in living-together or financial evidence, prepare temporary pathway first if needed, then progress residence.', caseType: 'Partner Residence', primaryAdviserId: sejoo, backupAdviserId: paul, priority: 'Normal', clientStatus: 'Active', nextAction: 'Review relationship evidence checklist.', nextActionDue: daysFromNow(7), notes: 'Client needs plain-English explanation of evidence gaps.',
      appliedStageIds: ['instruction-sent', 'documentation-gathering', 'family-temporary-visas-ready', 'residence-ready', 'residence-approved'], completedStageIds: ['instruction-sent'],
      deadlines: [{ type: 'Police Clearance Expiry Date', date: daysFromNow(63), note: 'UK police certificate.' }, { type: 'Filing Deadline Date', date: daysFromNow(28), note: 'Temporary visa first.' }],
      billing: [{ milestone: 'Deposit', dueDate: daysFromNow(-2), amount: 950, status: 'Invoiced', invoiceNo: 'INV-1044', triggerType: 'Date' }, { milestone: 'Residence ready billing', dueDate: '', amount: 950, status: 'WIP', invoiceNo: '', triggerType: 'Milestone', stageKey: 'residence-ready' }],
    });

    await insertSeedClient(poolClient, {
      firstName: 'Johan', lastName: 'van der Merwe', email: 'johan@example.com', phone: '+64 22 000 000', nationality: 'South Africa', dateOfBirth: '1983-07-22', location: 'Tauranga', familyMembers: [], matterName: '', caseStrategy: 'SMC strategy: confirm points position, skilled employment evidence and occupational fit before deciding whether to proceed under the points pathway.', caseType: 'SMC Residence - Points', primaryAdviserId: nadia, backupAdviserId: paul, priority: 'Normal', clientStatus: 'Active', nextAction: 'Confirm points assessment and employment documentation.', nextActionDue: daysFromNow(5), notes: 'Initial advice call completed. Awaiting employment agreement and role description.',
      appliedStageIds: ['instruction-sent', 'documentation-gathering', 'residence-ready', 'residence-approved'], completedStageIds: ['instruction-sent'],
      deadlines: [{ type: 'Filing Deadline Date', date: daysFromNow(45), note: 'Subject to document readiness.' }, { type: 'Police Clearance Expiry Date', date: daysFromNow(100), note: 'South African police clearance.' }],
      billing: [{ milestone: 'Eligibility advice', dueDate: daysFromNow(3), amount: 750, status: 'WIP', invoiceNo: '', triggerType: 'Date' }],
    });

    await poolClient.query('COMMIT');
  } catch (error) {
    await poolClient.query('ROLLBACK');
    throw error;
  } finally {
    poolClient.release();
  }
}

async function insertAdviser(client, values) {
  const result = await client.query(
    `INSERT INTO advisers (name, role, email, phone, licence, active, availability_status) VALUES ($1, $2, $3, $4, $5, $6, 'Available') RETURNING id`,
    values
  );
  return result.rows[0].id;
}

async function insertSeedClient(poolClient, seed) {
  const result = await poolClient.query(
    `INSERT INTO clients (first_name, last_name, email, phone, nationality, date_of_birth, location, sharepoint_folder_url, one_law_client_number, matter_name, case_strategy, case_type, primary_adviser_id, backup_adviser_id, priority, client_status, next_action, next_action_due, notes, family_members, document_checklist, next_action_log)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20::jsonb, $21::jsonb, $22::jsonb)
     RETURNING id`,
    [seed.firstName, seed.lastName, seed.email, seed.phone, seed.nationality, nullableDate(seed.dateOfBirth), seed.location, seed.sharepointFolderUrl || '', seed.oneLawClientNumber || '', seed.matterName || '', seed.caseStrategy || '', seed.caseType, seed.primaryAdviserId, seed.backupAdviserId, seed.priority, seed.clientStatus, seed.nextAction, seed.nextActionDue, seed.notes, JSON.stringify(seed.familyMembers || []), JSON.stringify(seed.documentChecklist || buildDocumentChecklist()), JSON.stringify(seed.nextActionLog || [])]
  );
  const clientId = result.rows[0].id;
  const stages = normaliseStages(buildStages(seed.appliedStageIds, seed.completedStageIds));
  for (const stage of stages) {
    await poolClient.query(
      `INSERT INTO client_stages (client_id, stage_key, stage_label, mandatory, applied, completed, completed_date, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [clientId, stage.id, stage.label, stage.mandatory, stage.applied, stage.completed, stage.completedDate || null, stage.sortOrder]
    );
  }
  for (const deadline of seed.deadlines || []) {
    const deadlineType = deadline.type || DEADLINE_TYPES[0];
    await poolClient.query(`INSERT INTO client_deadlines (client_id, deadline_type, deadline_date, note, action_status, review_date) VALUES ($1, $2, $3, $4, $5, $6)`, [clientId, deadlineType, deadline.date, deadline.note || '', normaliseDeadlineActionStatus(deadline.actionStatus || defaultDeadlineActionStatus(deadlineType)), nullableDate(deadline.reviewDate)]);
  }
  for (const item of seed.billing || []) {
    await poolClient.query(`INSERT INTO billing_milestones (client_id, milestone, due_date, amount, status, invoice_no, billing_trigger_type, billing_stage_key) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [clientId, item.milestone, item.dueDate || null, item.amount, normaliseBillingStatus(item.status), item.invoiceNo || '', normaliseBillingTriggerType(item.triggerType), item.stageKey || null]);
  }
}


function normaliseBillingStatus(status) {
  const value = String(status || '').trim();
  if (value === 'Overdue') return 'Overdue';
  if (value === 'Invoiced' || value === 'Paid') return 'Invoiced';
  return 'WIP';
}

function normaliseBillingTriggerType(value) {
  return String(value || '').trim() === 'Milestone' ? 'Milestone' : 'Date';
}

function normalisePersonalTaskStatus(value) {
  const status=String(value||'').trim();return ['Open','Assigned','In Progress','Completed','Silenced'].includes(status)?status:'Open';
}

function normalisePersonalTaskInput(input = {}) {
  return {
    id: input.id,
    adviserId: input.adviserId || '',
    assignedById: input.assignedById || '',
    delegated: Boolean(input.delegated),
    clientId: input.clientId || '',
    title: String(input.title || '').trim(),
    dueDate: nullableDate(input.dueDate) || '',
    status: normalisePersonalTaskStatus(input.status),
    note: String(input.note || '').trim(),
  };
}


function normaliseAppointmentType(value) {
  const type = String(value || '').trim();
  return APPOINTMENT_TYPES.includes(type) ? type : APPOINTMENT_TYPES[0];
}

function normaliseCalendarEntryInput(input = {}) {
  return {
    id: input.id,
    clientId: input.clientId || '',
    adviserId: input.adviserId || '',
    title: String(input.title || '').trim() || 'Appointment',
    appointmentType: normaliseAppointmentType(input.appointmentType),
    appointmentDate: nullableDate(input.appointmentDate) || todayDateOnly(),
    startTime: /^\d{2}:\d{2}$/.test(String(input.startTime || '')) ? String(input.startTime) : '',
    endTime: /^\d{2}:\d{2}$/.test(String(input.endTime || '')) ? String(input.endTime) : '',
    location: String(input.location || '').trim(),
    notes: String(input.notes || '').trim(),
    status: String(input.status || '').trim() === 'Completed' ? 'Completed' : 'Open',
  };
}

function normaliseBillingItems(inputItems = []) {
  if (!Array.isArray(inputItems)) return [];
  return inputItems.map((item) => ({
    id: item.id,
    milestone: String(item.milestone || '').trim(),
    dueDate: nullableDate(item.dueDate) || '',
    amount: Number(item.amount || 0),
    status: normaliseBillingStatus(item.status),
    invoiceNo: String(item.invoiceNo || '').trim(),
    triggerType: normaliseBillingTriggerType(item.triggerType),
    stageKey: normaliseStageKey(String(item.stageKey || '').trim()),
  })).filter((item) => item.milestone || item.dueDate || item.amount || item.invoiceNo || item.stageKey);
}

function normaliseNextActionLog(items = []) {
  const input = Array.isArray(items) ? items : [];
  return input
    .map((item, index) => ({
      id: String(item.id || `next-action-log-${Date.now()}-${index}`).trim(),
      action: String(item.action || item.nextAction || '').trim(),
      dueDate: nullableDate(item.dueDate || item.nextActionDue) || '',
      completedDate: nullableDate(item.completedDate) || '',
      completedAt: String(item.completedAt || '').trim(),
      replacedByAction: String(item.replacedByAction || '').trim(),
      replacedByDueDate: nullableDate(item.replacedByDueDate) || '',
    }))
    .filter((item) => item.action || item.dueDate)
    .slice(-200);
}

function parseNextActionLog(value) {
  if (!value) return [];
  if (Array.isArray(value)) return normaliseNextActionLog(value);
  try {
    return normaliseNextActionLog(JSON.parse(value));
  } catch {
    return [];
  }
}

const MATTER_STATUSES = ['Adviser action required', 'Client action required', 'Waiting on INZ', 'Waiting on third party', 'Ready to progress', 'No current action', 'Completed'];

function normaliseMatterStatus(value, clientStatus = 'Active', nextAction = '') {
  if (clientStatus === 'Closed') return 'Completed';
  const text = String(value || '').trim();
  const hasNextAction = Boolean(String(nextAction || '').trim());
  if (text === 'No current action' && hasNextAction) return 'Adviser action required';
  if (MATTER_STATUSES.includes(text)) return text;
  return hasNextAction ? 'Adviser action required' : 'No current action';
}

function normaliseMatterActivity(value = []) {
  let rows = value;
  if (typeof rows === 'string') {
    try { rows = JSON.parse(rows); } catch { rows = []; }
  }
  if (!Array.isArray(rows)) return [];
  const normalised = rows.map((item) => ({
    id: String(item?.id || `matter-activity-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`).slice(0, 160),
    type: String(item?.type || 'update').slice(0, 80),
    title: String(item?.title || 'Matter updated').slice(0, 300),
    detail: String(item?.detail || '').slice(0, 2400),
    createdAt: item?.createdAt || item?.created_at || new Date().toISOString(),
    createdBy: String(item?.createdBy || item?.created_by || '').slice(0, 240),
  }));
  const recent=normalised.slice(-250);
  const pin=normalised.slice().reverse().find(item=>['pinned-note','pinned-note-cleared'].includes(item.type));
  return pin&&!recent.includes(pin)?[pin,...normalised.slice(-249)]:recent;
}

function parseMatterActivity(value) {
  return normaliseMatterActivity(value);
}

function buildNextActionLog(existing, client) {
  const previousAction = String(existing?.next_action || '').trim();
  const previousDueDate = toDateOnly(existing?.next_action_due);
  const nextAction = String(client.nextAction || '').trim();
  const nextDueDate = nullableDate(client.nextActionDue) || '';
  const actionChanged = previousAction !== nextAction || previousDueDate !== nextDueDate;
  const hadPreviousAction = Boolean(previousAction || previousDueDate);
  const log = normaliseNextActionLog(existing?.next_action_log);

  if (!actionChanged || !hadPreviousAction) return log;

  const last = log[log.length - 1];
  const alreadyLogged = last && last.action === previousAction && last.dueDate === previousDueDate && last.replacedByAction === nextAction && last.replacedByDueDate === nextDueDate;
  if (alreadyLogged) return log;

  return normaliseNextActionLog([
    ...log,
    {
      id: `next-action-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      action: previousAction,
      dueDate: previousDueDate,
      completedDate: todayDateOnly(),
      completedAt: new Date().toISOString(),
      replacedByAction: nextAction,
      replacedByDueDate: nextDueDate,
    },
  ]);
}


function normaliseLibraryEntryInput(input = {}) {
  return {
    id: input.id || '',
    entryType: normaliseLibraryEntryType(input.entryType || input.entry_type),
    referenceCode: String(input.referenceCode || input.reference_code || '').trim(),
    title: String(input.title || '').trim(),
    category: normaliseLibraryCategory(input.category),
    status: normaliseLibraryStatus(input.status),
    officialUrl: String(input.officialUrl || input.official_url || '').trim(),
    versionLabel: String(input.versionLabel || input.version_label || '').trim(),
    acceptableUntil: nullableDate(input.acceptableUntil || input.acceptable_until) || '',
    relatedCaseTypes: parseJsonArray(input.relatedCaseTypes || input.related_case_types).filter((item) => CASE_TYPES.includes(item)),
    relatedDocumentItems: parseJsonArray(input.relatedDocumentItems || input.related_document_items).map((item) => String(item || '').trim()).filter(Boolean).slice(0, 50),
    internalSummary: String(input.internalSummary || input.internal_summary || '').trim(),
    adviserNotes: String(input.adviserNotes || input.adviser_notes || '').trim(),
    lastReviewed: nullableDate(input.lastReviewed || input.last_reviewed) || '',
    nextReviewDue: nullableDate(input.nextReviewDue || input.next_review_due) || '',
    reviewedBy: String(input.reviewedBy || input.reviewed_by || '').trim(),
  };
}

function normaliseLibraryEntryType(value) {
  return value === 'Form' ? 'Form' : 'Policy';
}

function normaliseLibraryStatus(value) {
  return LIBRARY_STATUSES.includes(value) ? value : 'Current';
}

function normaliseLibraryCategory(value) {
  return LIBRARY_CATEGORIES.includes(value) ? value : 'General';
}


function parseStringArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean);
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item || '').trim()).filter(Boolean) : [];
  } catch {
    return String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
  }
}

function hashPortalAccessCode(code) {
  const salt = crypto.randomBytes(16).toString('hex');
  const canonicalCode = normalisePortalAccessCodeForStorage(code);
  const hash = crypto.pbkdf2Sync(canonicalCode, salt, 120000, 32, 'sha256').toString('hex');
  return `pbkdf2:${salt}:${hash}`;
}

function verifyStoredPortalAccessCode(code, stored) {
  if (!code || !stored) return false;
  const parts = String(stored).split(':');
  let iterations = 120000;
  let salt = '';
  let expected = '';
  if (parts.length === 3 && parts[0] === 'pbkdf2') {
    [, salt, expected] = parts;
  } else if (parts.length === 4 && parts[0] === 'pbkdf2-sha256') {
    iterations = Number(parts[1]) || 120000;
    salt = parts[2];
    expected = parts[3];
  } else {
    return false;
  }
  if (!/^[0-9a-f]+$/i.test(expected) || expected.length !== 64 || !salt) return false;
  const expectedBuffer = Buffer.from(expected, 'hex');
  for (const candidate of portalAccessCodeVariants(code)) {
    const actual = crypto.pbkdf2Sync(candidate, salt, iterations, 32, 'sha256');
    try {
      if (actual.length === expectedBuffer.length && crypto.timingSafeEqual(actual, expectedBuffer)) return true;
    } catch {
      // Try the next normalised variant.
    }
  }
  return false;
}

function portalAccessCodeVariants(code) {
  const raw = String(code || '').normalize('NFKC').trim();
  const normalised = normalisePortalAccessCodeForStorage(raw);
  const compact = normalised.replace(/-/g, '');
  return [...new Set([raw, normalised, compact].filter(Boolean))];
}

function normalisePortalAccessCodeForStorage(code) {
  return String(code || '').normalize('NFKC').trim().replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, '').toUpperCase();
}

function normaliseCommercialPortalEmail(value) {
  return String(value || '').normalize('NFKC').trim().toLowerCase();
}

function toDateTimeLabel(value) {
  if (!value) return '';
  try {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toISOString();
  } catch {
    return '';
  }
}


function parseJsonObject(value) {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function parseJsonArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean);
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item || '').trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}


function parsePortalResourceSettings(value) {
  if (!value) return normalisePortalResourceSettings({});
  if (typeof value === 'object') return normalisePortalResourceSettings(value);
  try {
    return normalisePortalResourceSettings(JSON.parse(value));
  } catch {
    return normalisePortalResourceSettings({});
  }
}

function normalisePortalResourceSettings(value = {}) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return PORTAL_RESOURCE_KEYS.reduce((settings, key) => {
    const raw = input[key];
    if (typeof raw === 'boolean') {
      settings[key] = { enabled: raw, clientNote: '' };
    } else if (raw && typeof raw === 'object') {
      settings[key] = {
        enabled: Boolean(raw.enabled),
        clientNote: String(raw.clientNote || raw.client_note || raw.note || '').trim().slice(0, 1200),
      };
    } else {
      settings[key] = { enabled: false, clientNote: '' };
    }
    return settings;
  }, {});
}

function normaliseClientInput(input) {
  const client = {
    id: input.id,
    firstName: input.firstName || '',
    lastName: input.lastName || 'Unnamed client',
    email: input.email || '',
    phone: input.phone || '',
    nationality: input.nationality || '',
    dateOfBirth: input.dateOfBirth || '',
    location: input.location || '',
    sharepointFolderUrl: input.sharepointFolderUrl || '',
    oneLawClientNumber: String(input.oneLawClientNumber || input.one_law_client_number || '').trim(),
    matterName: input.matterName || '',
    caseStrategy: input.caseStrategy || '',
    caseType: CASE_TYPES.includes(input.caseType) ? input.caseType : CASE_TYPES[0],
    primaryAdviserId: input.primaryAdviserId || '',
    backupAdviserId: input.backupAdviserId || '',
    priority: input.priority || 'Normal',
    clientStatus: input.clientStatus || 'Active',
    nextAction: input.nextAction || '',
    nextActionDue: input.nextActionDue || null,
    nextActionLog: normaliseNextActionLog(input.nextActionLog),
    matterStatus: normaliseMatterStatus(input.matterStatus || input.matter_status, input.clientStatus, input.nextAction),
    matterReviewDate: input.matterReviewDate || input.matter_review_date || null,
    matterActivity: normaliseMatterActivity(input.matterActivity || input.matter_activity),
    portalEnabled: Boolean(input.portalEnabled) || Boolean(input.portalPublishNow),
    portalEmail: String(input.portalEmail || (input.portalPublishNow ? input.email : '') || '').trim(),
    portalStatusUpdate: String(input.portalStatusUpdate || '').trim(),
    portalNextStep: String(input.portalNextStep || '').trim(),
    portalVisibleDocumentIds: parseStringArray(input.portalVisibleDocumentIds),
    portalVisibleDeadlineIds: parseStringArray(input.portalVisibleDeadlineIds),
    portalVisibleAppointmentIds: parseStringArray(input.portalVisibleAppointmentIds),
    portalVisibleBillingIds: parseStringArray(input.portalVisibleBillingIds),
    portalResourceSettings: normalisePortalResourceSettings(input.portalResourceSettings),
    portalNewAccessCode: String(input.portalNewAccessCode || '').trim(),
    portalPublishNow: Boolean(input.portalPublishNow),
    notes: input.notes || '',
    stages: normaliseStages(input.stages || []),
    deadlines: normaliseClientDeadlines(input.deadlines),
    billing: normaliseBillingItems(input.billing),
    familyMembers: normaliseFamilyMembers(input.familyMembers),
    documentChecklist: normaliseDocumentChecklist(input.documentChecklist),
  };
  return client;
}


function normaliseDeadlineActionStatus(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (['active', 'show', 'shown', 'required', 'requires-action', 'dashboard', 'yes', 'true'].includes(raw)) return 'active';
  if (['watching', 'watch', 'default'].includes(raw)) return 'watching';
  if (['deferred', 'defer', 'snoozed'].includes(raw)) return 'deferred';
  if (['completed', 'complete', 'replaced', 'closed'].includes(raw)) return 'completed';
  return 'historical';
}

function defaultDeadlineActionStatus(type = '', source = '') {
  const text = String(type || '').toLowerCase();
  if (source === 'document-expiry') return 'historical';
  if (text.includes('ppi') || text.includes('filing') || text.includes('visa')) return 'active';
  if (text.includes('medical') || text.includes('police')) return 'historical';
  return 'active';
}

function normaliseClientDeadlines(input = []) {
  if (!Array.isArray(input)) return [];
  return input
    .map((deadline, index) => {
      const type = String(deadline.type || deadline.deadline_type || DEADLINE_TYPES[0]).trim() || DEADLINE_TYPES[0];
      return {
        id: deadline.id || `deadline-${index}-${Date.now()}`,
        type,
        date: nullableDate(deadline.date || deadline.deadline_date) || '',
        note: String(deadline.note || '').trim(),
        actionStatus: normaliseDeadlineActionStatus(deadline.actionStatus || deadline.action_status || defaultDeadlineActionStatus(type)),
        reviewDate: nullableDate(deadline.reviewDate || deadline.review_date) || '',
      };
    })
    .filter((deadline) => deadline.type || deadline.date || deadline.note);
}

function normaliseFamilyMembers(inputMembers = []) {
  if (!Array.isArray(inputMembers)) return [];
  return inputMembers
    .map((member, index) => ({
      id: member.id || `member-${index}-${Date.now()}`,
      relationship: member.relationship === 'Spouse/Partner' ? 'Spouse/Partner' : 'Child',
      name: String(member.name || '').trim(),
      nationality: String(member.nationality || '').trim(),
      email: String(member.email || '').trim(),
      dateOfBirth: nullableDate(member.dateOfBirth) || '',
    }))
    .filter((member) => member.name || member.email || member.nationality || member.dateOfBirth);
}

function parseFamilyMembers(value) {
  if (!value) return [];
  if (Array.isArray(value)) return normaliseFamilyMembers(value);
  try {
    return normaliseFamilyMembers(JSON.parse(value));
  } catch {
    return [];
  }
}

function buildDocumentChecklist(items = []) {
  return normaliseDocumentChecklist(items);
}

function normaliseDocumentChecklist(items = []) {
  const input = Array.isArray(items) ? items : [];
  const templateRows = DOCUMENT_CHECKLIST_TEMPLATES.map((template) => {
    const legacyMedical = template.id === 'medical-certificate'
      ? input.find((item) => item.id === 'medicals' || String(item.name || '').trim().toLowerCase() === 'medicals')
      : null;
    const existing = input.find((item) => item.id === template.id || String(item.name || '').toLowerCase() === template.name.toLowerCase()) || legacyMedical || {};
    const applied = existing.applied !== false;
    return {
      id: template.id,
      name: template.name,
      applied,
      custom: false,
      expiryDate: nullableDate(existing.expiryDate || existing.expiry_date) || '',
      obtained: applied ? Boolean(existing.obtained) : false,
      actionStatus: normaliseDeadlineActionStatus(existing.actionStatus || existing.action_status || defaultDeadlineActionStatus(template.name, 'document-expiry')),
      reviewDate: nullableDate(existing.reviewDate || existing.review_date) || '',
    };
  });
  const templateIds = new Set(DOCUMENT_CHECKLIST_TEMPLATES.map((template) => template.id));
  const templateNames = new Set(DOCUMENT_CHECKLIST_TEMPLATES.map((template) => template.name.toLowerCase()));
  const customRows = input
    .filter((item) => {
      const id = String(item.id || '').trim();
      const name = String(item.name || '').trim().toLowerCase();
      if (id === 'medicals' || name === 'medicals') return false;
      return item.custom || (id && !templateIds.has(id)) || (name && !templateNames.has(name));
    })
    .map((item, index) => {
      const applied = item.applied !== false;
      return {
        id: String(item.id || `custom-doc-${index + 1}`).trim(),
        name: String(item.name || 'Custom document').trim(),
        applied,
        custom: true,
        expiryDate: nullableDate(item.expiryDate || item.expiry_date) || '',
        obtained: applied ? Boolean(item.obtained) : false,
        actionStatus: normaliseDeadlineActionStatus(item.actionStatus || item.action_status || defaultDeadlineActionStatus(item.name, 'document-expiry')),
        reviewDate: nullableDate(item.reviewDate || item.review_date) || '',
      };
    })
    .filter((item) => item.name);
  return [...templateRows, ...customRows];
}

function parseDocumentChecklist(value) {
  if (!value) return buildDocumentChecklist();
  if (Array.isArray(value)) return normaliseDocumentChecklist(value);
  try {
    return normaliseDocumentChecklist(JSON.parse(value));
  } catch {
    return buildDocumentChecklist();
  }
}

function normaliseStageKey(value) {
  const key = String(value || '').trim();
  return STAGE_KEY_ALIASES[key] || key;
}

function sortStages(stages = []) {
  return [...(stages || [])].sort((a, b) => Number(a.sortOrder || 999) - Number(b.sortOrder || 999));
}

function reindexStages(stages = []) {
  return (stages || []).map((stage, index) => ({ ...stage, sortOrder: index + 1 }));
}

function buildStages(appliedIds = [], completedIds = []) {
  const applied = new Set([...appliedIds.map(normaliseStageKey), ...STAGE_TEMPLATES.filter((stage) => stage.mandatory).map((stage) => stage.id)]);
  const completed = new Set(completedIds.map(normaliseStageKey));
  return STAGE_TEMPLATES.map((stage) => ({
    ...stage,
    custom: false,
    applied: stage.mandatory || applied.has(stage.id),
    completed: completed.has(stage.id),
    completedDate: completed.has(stage.id) ? daysFromNow(0) : '',
  }));
}

function normaliseStages(inputStages = []) {
  const input = Array.isArray(inputStages) ? inputStages : [];
  const templateKeys = new Set(STAGE_TEMPLATES.map((stage) => stage.id));
  const templateRows = STAGE_TEMPLATES.map((template) => {
    const existing = input.find((stage) => normaliseStageKey(stage.id || stage.stageKey) === template.id) || {};
    const applied = template.mandatory || Boolean(existing.applied);
    return {
      id: template.id,
      label: template.label,
      mandatory: template.mandatory,
      custom: false,
      applied,
      completed: applied ? Boolean(existing.completed) : false,
      completedDate: applied && existing.completed ? (existing.completedDate || daysFromNow(0)) : '',
      sortOrder: Number.isFinite(Number(existing.sortOrder)) ? Number(existing.sortOrder) : template.sortOrder,
    };
  });
  const customRows = input
    .filter((stage) => {
      const key = normaliseStageKey(stage.id || stage.stageKey);
      return key && !templateKeys.has(key);
    })
    .map((stage, index) => {
      const applied = stage.applied !== false;
      return {
        id: String(stage.id || stage.stageKey || `custom-stage-${index + 1}`).trim(),
        label: String(stage.label || stage.stageLabel || 'Custom stage').trim(),
        mandatory: false,
        custom: true,
        applied,
        completed: applied ? Boolean(stage.completed) : false,
        completedDate: applied && stage.completed ? (stage.completedDate || daysFromNow(0)) : '',
        sortOrder: Number.isFinite(Number(stage.sortOrder)) ? Number(stage.sortOrder) : STAGE_TEMPLATES.length + index + 1,
      };
    })
    .filter((stage) => stage.label);
  return reindexStages(sortStages([...templateRows, ...customRows]));
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function nullableUuid(value) {
  return isUuid(value) ? value : null;
}

function addCalendarMonthsDate(value, months) {
  const text = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split('-').map(Number);
  const monthIndex = (month - 1) + Number(months || 0);
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

function nullableDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value : null;
}

function toDateOnly(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function todayDateOnly() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function daysFromNow(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function securityHeaders() {
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
}

function apiHeaders(extra = {}) {
  return {
    ...securityHeaders(),
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-headers': 'content-type, authorization, x-crm-token',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    ...extra,
  };
}

function json(body, statusCode = 200) {
  return {
    statusCode,
    headers: apiHeaders(),
    body: JSON.stringify(body),
  };
}

function empty(statusCode = 204) {
  return {
    statusCode,
    headers: apiHeaders({ 'content-type': 'text/plain; charset=utf-8' }),
    body: '',
  };
}
