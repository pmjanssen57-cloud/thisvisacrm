import {getDatabase} from '@netlify/database';
import {DIRECTED} from './_intake-entry.mjs';
import {AUTO_REPLY_KINDS,normaliseAutoReplySettings,validateAutoReplySettings,validReplyEmail,autoReplyEnabled,buildAutoReply} from '../../src/form-auto-replies.mjs';

export function formReplyDatabase(){const connectionString=process.env.NETLIFY_DB_URL||process.env.NETLIFY_DATABASE_URL||process.env.DATABASE_URL;return connectionString?getDatabase({connectionString}):getDatabase();}
export async function readAutoReplySettings(database){
  const [row]=await database.sql`SELECT settings_json,activated_at,updated_at,updated_by FROM form_auto_reply_settings WHERE id='main'`;
  return {settings:normaliseAutoReplySettings(row?.settings_json||{}),activatedAt:row?.activated_at,updatedAt:row?.updated_at,updatedBy:row?.updated_by||''};
}
export async function autoReplyAdmin(database,action,body={},actor='CRM administrator'){
  // The CRM caller must enforce administrator access before reaching this module.
  if(action==='saveFormAutoReplies'){
    const settings=validateAutoReplySettings(body.settings||{});
    await database.sql`UPDATE form_auto_reply_settings SET settings_json=${JSON.stringify(settings)}::jsonb,updated_at=NOW(),updated_by=${actor} WHERE id='main'`;
  }
  if(action==='retryFailedFormAutoReplies'){
    // An unknown provider outcome is deliberately excluded: retrying could duplicate mail.
    await database.sql`UPDATE form_auto_reply_jobs SET status='Pending',attempts=0,next_attempt_at=NOW(),updated_at=NOW() WHERE status='Failed' AND created_at>NOW()-INTERVAL '7 days'`;
  }
  const [settings,counts,recent]=await Promise.all([
    readAutoReplySettings(database),
    database.sql`SELECT status,COUNT(*)::int AS count FROM form_auto_reply_jobs GROUP BY status`,
    database.sql`SELECT id,kind,to_email,status,attempts,error_message,created_at,sent_at FROM form_auto_reply_jobs ORDER BY created_at DESC,id DESC LIMIT 12`,
  ]);
  return {autoReplySettings:settings.settings,autoReplyStatus:{counts,recent,updatedAt:settings.updatedAt,updatedBy:settings.updatedBy}};
}
export async function enqueueAutoReply(database,{recordType,recordId,kind,email,context={},occurredAt}){
  if(!AUTO_REPLY_KINDS[kind]||!recordId)return null;
  const config=await readAutoReplySettings(database);
  // Old submissions must not receive a new acknowledgement just because code was updated.
  if(!config.activatedAt||!occurredAt||!Number.isFinite(Date.parse(occurredAt))||new Date(occurredAt)<new Date(config.activatedAt))return null;
  const recipientValid=validReplyEmail(email);
  const status=recipientValid&&autoReplyEnabled(config.settings,kind)?'Pending':'Skipped';
  const safeContext={firstName:String(context.firstName||'there').slice(0,160),seminarTitle:String(context.seminarTitle||'').slice(0,300),organisation:String(context.organisation||'').slice(0,300)};
  const [job]=await database.sql`INSERT INTO form_auto_reply_jobs(record_type,record_id,kind,to_email,context_json,status,error_message)
    VALUES(${recordType},${recordId},${kind},${String(email||'').trim().toLowerCase().slice(0,254)},${JSON.stringify(safeContext)}::jsonb,${status},${!recipientValid?'No valid recipient email address.':status==='Skipped'?'Automatic replies disabled for this form.':null})
    ON CONFLICT(record_type,record_id,kind) DO NOTHING RETURNING id`;
  return job?.id||null;
}
export async function captureIntakeReply(database,intakeId,{initialOnly=false}={}){
  try{
    const [row]=await database.sql`SELECT id,email,applicant_first_name,raw_payload,created_at,status FROM intake_enquiries WHERE id=${intakeId}`;
    if(!row||/archived|spam/i.test(row.status||''))return;
    const p=row.raw_payload||{};
    if(initialOnly&&p.assessmentEntryMode===DIRECTED)return;
    const kind=initialOnly?'initial':p.formType==='contact'?'contact':'assessment';
    const occurredAt=initialOnly?p.initialEnquiryReceivedAt||row.created_at:p.assessmentCompletedAt||row.created_at;
    const id=await enqueueAutoReply(database,{recordType:'intake',recordId:row.id,kind,email:row.email,occurredAt,context:{firstName:row.applicant_first_name}});
    // Sending is handled by the scheduled worker; saving the form never waits for Outlook.
    return id;
  }catch(error){console.warn('Client receipt could not be queued',error?.message||'Queue unavailable');}
}
export async function captureSeminarReply(database,registrationId){
  try{
    const [r]=await database.sql`SELECT r.id,r.email,r.full_name,r.created_at,s.title FROM seminar_registrations r JOIN seminars s ON s.id=r.seminar_id WHERE r.id=${registrationId}`;
    if(r)return await enqueueAutoReply(database,{recordType:'seminar_registration',recordId:r.id,kind:'seminar',email:r.email,occurredAt:r.created_at,context:{firstName:String(r.full_name||'').trim().split(/\s+/)[0],seminarTitle:r.title}});
  }catch(error){console.warn('Seminar receipt could not be queued',error?.message||'Queue unavailable');}
}
export async function captureEmployerReply(database,questionnaireId){
  try{
    const [r]=await database.sql`SELECT id,contact_email,contact_first_name,legal_name,submitted_at FROM employer_accreditation_questionnaires WHERE id=${questionnaireId}`;
    if(r)return await enqueueAutoReply(database,{recordType:'employer_questionnaire',recordId:r.id,kind:'employer',email:r.contact_email,occurredAt:r.submitted_at,context:{firstName:r.contact_first_name,organisation:r.legal_name}});
  }catch(error){console.warn('Employer receipt could not be queued',error?.message||'Queue unavailable');}
}
export async function recoverUnqueuedReceipts(database){
  // Recover a form saved just before a temporary queue failure. The activation
  // boundary excludes existing submissions; a newly completed old draft qualifies.
  const rows=await database.sql`WITH possible AS (
    SELECT e.id,'intake' AS source,e.created_at,
      CASE WHEN e.raw_payload->>'formType'='contact' THEN 'contact'
        WHEN e.raw_payload->>'assessmentCompletedAt' IS NOT NULL THEN 'assessment'
        WHEN e.raw_payload->>'intakeJourney' IS NOT NULL THEN 'initial' ELSE 'assessment' END AS kind
    FROM intake_enquiries e CROSS JOIN form_auto_reply_settings s
    WHERE s.id='main' AND e.status NOT IN ('Archived','Spam / Duplicate')
      AND (e.created_at>=s.activated_at OR e.raw_payload->>'assessmentCompletedAt'>=to_char(s.activated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS'))
      AND NOT (COALESCE(e.raw_payload->>'assessmentEntryMode','')=${DIRECTED} AND e.raw_payload->>'assessmentCompletedAt' IS NULL AND e.raw_payload->>'intakeJourney' IS NOT NULL)
    UNION ALL
    SELECT r.id,'seminar_registration',r.created_at,'seminar' FROM seminar_registrations r CROSS JOIN form_auto_reply_settings s WHERE s.id='main' AND r.created_at>=s.activated_at AND r.status NOT IN ('Spam / Duplicate','Declined')
    UNION ALL
    SELECT q.id,'employer_questionnaire',q.submitted_at,'employer' FROM employer_accreditation_questionnaires q CROSS JOIN form_auto_reply_settings s WHERE s.id='main' AND q.submitted_at>=s.activated_at AND q.status NOT IN ('Archived','Spam / Duplicate')
  ) SELECT p.id,p.source,p.kind FROM possible p WHERE NOT EXISTS (
    SELECT 1 FROM form_auto_reply_jobs j WHERE j.record_type=p.source AND j.record_id=p.id AND j.kind=p.kind
  ) ORDER BY p.created_at,p.id LIMIT 5`;
  await Promise.all(rows.map(r=>r.source==='intake'?captureIntakeReply(database,r.id,{initialOnly:r.kind==='initial'}):r.source==='seminar_registration'?captureSeminarReply(database,r.id):captureEmployerReply(database,r.id)));
  return rows.length;
}
export async function sendAutoReplyMail({email,message},env=process.env,request=fetch){
  const tenant=env.MICROSOFT_TENANT_ID,client=env.MICROSOFT_CLIENT_ID,secret=env.MICROSOFT_CLIENT_SECRET;
  const from=String(env.MICROSOFT_NOTIFICATION_FROM_EMAIL||'THiS@turnerhopkins.co.nz').trim();
  if(!tenant||!client||!secret||!validReplyEmail(from))throw Error('Microsoft email configuration is incomplete.');
  const response=await request(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:client,client_secret:secret,scope:'https://graph.microsoft.com/.default',grant_type:'client_credentials'}),signal:AbortSignal.timeout(5000)});
  const data=await response.json().catch(()=>({}));if(!response.ok||!data.access_token)throw Error('Microsoft email authorisation failed.');
  let sent;
  try{sent=await request(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(from)}/sendMail`,{method:'POST',headers:{authorization:`Bearer ${data.access_token}`,'content-type':'application/json'},body:JSON.stringify({message:{subject:message.subject,body:{contentType:'HTML',content:message.html},toRecipients:[{emailAddress:{address:email}}],replyTo:[{emailAddress:{address:message.replyToEmail}}]},saveToSentItems:true}),signal:AbortSignal.timeout(7000)});}
  catch{throw Object.assign(Error('Mail outcome is uncertain. Check Microsoft Sent Items before sending another copy.'),{uncertain:true});}
  if(sent.status!==202)throw Object.assign(Error(`Microsoft mail request returned HTTP ${sent.status}.`),{uncertain:sent.status>=500||sent.ok});
  return {requestId:sent.headers.get('request-id')||''};
}
async function sourceAllowsReceipt(database,job){
  let rows=[];
  if(job.record_type==='intake')rows=await database.sql`SELECT status FROM intake_enquiries WHERE id=${job.record_id}`;
  if(job.record_type==='seminar_registration')rows=await database.sql`SELECT status FROM seminar_registrations WHERE id=${job.record_id}`;
  if(job.record_type==='employer_questionnaire')rows=await database.sql`SELECT status FROM employer_accreditation_questionnaires WHERE id=${job.record_id}`;
  return Boolean(rows[0]&&!/archived|spam|declined/i.test(rows[0].status||''));
}
export async function runAutoReplies(database,{sendMail=sendAutoReplyMail,limit=5,now=new Date()}={}){
  await recoverUnqueuedReceipts(database);
  // Preparing means no send was started; Sending may already have reached Microsoft.
  await database.sql`UPDATE form_auto_reply_jobs SET status='Failed',next_attempt_at=NOW(),error_message='Preparation interrupted; safe to retry.',updated_at=NOW() WHERE status='Preparing' AND claimed_at<NOW()-INTERVAL '5 minutes'`;
  const interrupted=await database.sql`UPDATE form_auto_reply_jobs SET status='Unknown',error_message='Send interrupted. Check Microsoft Sent Items; not automatically resent.',updated_at=NOW() WHERE status='Sending' AND claimed_at<NOW()-INTERVAL '5 minutes' RETURNING email_log_id,error_message`;
  for(const row of interrupted)if(row.email_log_id)await database.sql`UPDATE email_notifications SET status='Unknown',failure_message=${row.error_message},updated_at=NOW() WHERE id=${row.email_log_id}`;
  await database.sql`UPDATE form_auto_reply_jobs SET status='Skipped',error_message='Receipt older than seven days; not sent automatically.',updated_at=NOW() WHERE status IN ('Pending','Failed') AND created_at<NOW()-INTERVAL '7 days'`;
  const config=await readAutoReplySettings(database);
  const candidates=await database.sql`SELECT id FROM form_auto_reply_jobs WHERE status IN ('Pending','Failed') AND attempts<5 AND next_attempt_at<=NOW() ORDER BY created_at,id LIMIT ${Math.max(1,Math.min(5,limit))}`;
  const result={sent:0,failed:0,unknown:0,skipped:0};
  // Five bounded requests in parallel fit within Netlify's 30-second scheduled limit.
  await Promise.all(candidates.map(async candidate=>{
    const [job]=await database.sql`UPDATE form_auto_reply_jobs SET status='Preparing',attempts=attempts+1,claimed_at=NOW(),updated_at=NOW() WHERE id=${candidate.id} AND status IN ('Pending','Failed') AND attempts<5 AND next_attempt_at<=NOW() RETURNING *`;
    if(!job)return;
    let logId=null,providerAccepted=false;
    try{
      if(!autoReplyEnabled(config.settings,job.kind)||!(await sourceAllowsReceipt(database,job))){
        await database.sql`UPDATE form_auto_reply_jobs SET status='Skipped',error_message='Automatic replies disabled, or submission removed/closed as spam or declined.',updated_at=NOW() WHERE id=${job.id}`;result.skipped++;return;
      }
      const definition=AUTO_REPLY_KINDS[job.kind];
      const [template]=await database.sql`SELECT subject,body_text,body_html FROM email_templates WHERE template_key=${definition.key}`;
      const message=buildAutoReply({kind:job.kind,context:job.context_json,settings:config.settings,template:template?{subject:template.subject,bodyText:template.body_text,bodyHtml:template.body_html}:{},now});
      // Log and mark Sending in one statement so a crash never causes an automatic duplicate.
      const [marked]=await database.sql`WITH log AS (
        INSERT INTO email_notifications(related_record_type,related_record_id,template_key,from_email,from_name,to_email,subject,body_text,body_html,status,sent_by)
        VALUES(${job.record_type},${job.record_id},${definition.key},${process.env.MICROSOFT_NOTIFICATION_FROM_EMAIL||'THiS@turnerhopkins.co.nz'},'Turner Hopkins Immigration Specialists',${job.to_email},${message.subject},${message.bodyText},${message.html},'Sending','Automatic form receipt') RETURNING id
      ) UPDATE form_auto_reply_jobs SET status='Sending',email_log_id=log.id,claimed_at=NOW(),updated_at=NOW() FROM log WHERE form_auto_reply_jobs.id=${job.id} RETURNING log.id`;
      logId=marked.id;
      const sent=await sendMail({email:job.to_email,message});
      providerAccepted=true;
      await database.sql`UPDATE form_auto_reply_jobs SET status='Sent',sent_at=NOW(),provider_request_id=${sent?.requestId||''},error_message=NULL,updated_at=NOW() WHERE id=${job.id}`;
      await database.sql`UPDATE email_notifications SET status='Sent',sent_at=NOW(),provider_request_id=${sent?.requestId||''},failure_message=NULL,updated_at=NOW() WHERE id=${logId}`;
      result.sent++;
    }catch(error){
      const status=providerAccepted||error?.uncertain?'Unknown':'Failed';
      const detail=String(error?.message||'Automatic reply failed').slice(0,1000);
      await database.sql`UPDATE form_auto_reply_jobs SET status=${status},error_message=${detail},next_attempt_at=NOW()+INTERVAL '5 minutes',updated_at=NOW() WHERE id=${job.id}`;
      if(logId)await database.sql`UPDATE email_notifications SET status=${status},failed_at=NOW(),failure_message=${detail},updated_at=NOW() WHERE id=${logId}`;
      result[status==='Unknown'?'unknown':'failed']++;
    }
  }));
  return result;
}
