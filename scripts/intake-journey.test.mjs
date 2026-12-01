import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {createIntakeFixture} from './intake-test-fixture.mjs';
let f;
before(async()=>{f=await createIntakeFixture();});
after(async()=>{await f.close();});
beforeEach(async()=>{await f.reset();});
const initial=(extra={})=>f.call('?journey=initial',{token:f.token(),payload:{...f.basic,...extra}});
const records=async()=> (await f.pg.query('SELECT * FROM intake_enquiries')).rows;
const draft=async()=> (await f.pg.query('SELECT * FROM intake_drafts')).rows[0];

test('initial enquiry requires explicit consent, valid contact details and a message',async()=>{
  for(const patch of [{consentToContact:false},{privacyAcknowledged:false},{email:'not-email'},{helpNeeded:''},{targetPathway:''},{consentToContact:'false'}])assert.equal((await initial(patch)).status,400);
  assert.equal((await records()).length,0);assert.equal(f.mail.length,0);
});
test('initial submission creates a durable enquiry, continuation draft and one notification',async()=>{
  const r=await initial({healthDetails:'Not part of first contact',initialEnquiryStage:'Further assessment completed'});
  assert.equal(r.status,200);assert.equal(r.draft.submittedIntakeId,r.intakeId);
  const [row]=await records();assert.equal(row.raw_payload.initialEnquiryStage,'Initial enquiry received');
  assert.equal(row.raw_payload.healthDetails,'');assert.equal(row.raw_payload.initialEnquiry.healthDetails,undefined);
  assert.equal(row.raw_payload.assessmentProgressPercent,0);assert.equal(f.mail.length,1);
  assert.match(f.mail[0].message.subject,/Initial enquiry received/);
  assert.match(JSON.stringify(f.mail[0]),/residence options/);
  assert(!JSON.stringify(row).includes(r.draft.token));
});
test('simultaneous initial retries create one record, one draft and one notification',async()=>{
  const token=f.token();const rs=await Promise.all([1,2,3].map(()=>f.call('?journey=initial',{token,payload:f.basic})));
  assert(rs.every(r=>r.status===200));assert.equal(new Set(rs.map(r=>r.intakeId)).size,1);
  assert.equal((await records()).length,1);assert.equal((await f.pg.query('SELECT * FROM intake_drafts')).rows.length,1);assert.equal(f.mail.length,1);
});
test('partial assessment is visible on the original enquiry and preserves staff work',async()=>{
  const r=await initial();
  await f.pg.query("UPDATE intake_enquiries SET status='Contacted',adviser_assessment_notes='Staff review retained' WHERE id=$1",[r.intakeId]);
  const saved=await f.call('?draft=save',{token:r.draft.token,step:6,payload:{...f.basic,occupation:'Engineer',hasPartner:'Yes',partnerOccupation:'Teacher'}});
  assert.equal(saved.status,200);assert.equal(saved.draft.payload.initialEnquiryStage,'Further assessment started');
  const [row]=await records();assert.equal(row.id,r.intakeId);assert.equal(row.raw_payload.occupation,'Engineer');assert.equal(row.raw_payload.partnerOccupation,'Teacher');
  assert.equal(row.raw_payload.assessmentProgressPercent,71);assert.equal(row.status,'Contacted');assert.equal(row.adviser_assessment_notes,'Staff review retained');
  assert.equal(row.raw_payload.initialEnquiry.helpNeeded,f.basic.helpNeeded);assert.equal(f.mail.length,1);
});
test('completion and retry update the same enquiry and send one completion notification',async()=>{
  const r=await initial();
  const submitted=await f.call('',{resumeToken:r.draft.token,payload:{...f.basic,occupation:'Engineer'}});
  assert.equal(submitted.status,200);assert.equal(submitted.intakeId,r.intakeId);assert.equal((await records()).length,1);
  assert.equal((await records())[0].raw_payload.initialEnquiryStage,'Further assessment completed');assert.equal((await draft()).status,'Submitted');
  assert.equal(f.mail.length,2);assert.match(f.mail[1].message.subject,/Further assessment completed/);
  const retry=await f.call('',{resumeToken:r.draft.token,payload:{...f.basic,occupation:'A retry must not overwrite'}});
  assert.equal(retry.intakeId,r.intakeId);assert.equal(f.mail.length,2);assert.equal((await records())[0].raw_payload.occupation,'Engineer');
  assert.equal((await f.call('?draft=save',{token:r.draft.token,payload:f.basic})).status,409);
});
test('concurrent completion requests keep a single completion and notification',async()=>{
  const r=await initial();const rs=await Promise.all([1,2].map(()=>f.call('',{resumeToken:r.draft.token,payload:f.basic})));
  assert(rs.every(x=>x.status===200));assert(rs.every(x=>x.intakeId===r.intakeId));assert.equal((await records()).length,1);assert.equal(f.mail.length,2);
});
test('draft CV uploads are attached to the captured enquiry before completion',async()=>{
  const r=await initial();const query='?draft=upload&kind=applicantCv&fileName=cv.pdf&token='+r.draft.token;
  const upload=await f.call(query,new TextEncoder().encode('%PDF-1.7 synthetic CV'),{'content-type':'application/pdf'});
  assert.equal(upload.status,200);assert.equal((await records())[0].raw_payload.intakeUploads.applicantCv.fileName,'cv.pdf');assert.equal(f.files.size,1);
  const removed=await f.call('?draft=remove-upload',{token:r.draft.token,kind:'applicantCv'});assert.equal(removed.status,200);assert.deepEqual((await records())[0].raw_payload.intakeUploads,{});
});
test('completion notification waits for selected CV uploads and survives a retry',async()=>{
  const r=await initial();const result=await f.call('',{resumeToken:r.draft.token,payload:{...f.basic,applicantCvExpected:true}});
  assert.equal(result.intakeId,r.intakeId);assert.deepEqual(result.expectedUploads,['applicantCv']);assert.equal(f.mail.length,1);
  const query=`?upload=1&intakeId=${r.intakeId}&token=${result.uploadToken}&kind=applicantCv&fileName=cv.pdf`;
  assert.equal((await f.call(query,new TextEncoder().encode('%PDF-1.7 test'),{'content-type':'application/pdf'})).status,200);
  assert.equal(f.mail.length,2);await f.retry();assert.equal(f.mail.length,2);
});
test('expired continuation cannot overwrite the captured enquiry',async()=>{
  const r=await initial();await f.pg.query("UPDATE intake_drafts SET expires_at=NOW()-INTERVAL '1 day'");
  assert.equal((await f.call('?draft=save',{token:r.draft.token,step:7,payload:{...f.basic,occupation:'Must not save'}})).status,410);
  assert.equal((await records())[0].raw_payload.occupation,'');assert.equal((await records()).length,1);
});
test('a stale initial retry cannot recreate a rotated or removed continuation token',async()=>{
  const token=f.token();const r=await f.call('?journey=initial',{token,payload:f.basic});
  await f.pg.query('UPDATE intake_drafts SET resume_token_hash=$1',[f.token()]);
  assert.equal((await f.call('?journey=initial',{token,payload:f.basic})).status,410);
  assert.equal((await records()).length,1);assert.equal((await f.pg.query('SELECT * FROM intake_drafts')).rows.length,1);assert.equal(f.mail.length,1);assert(r.intakeId);
});
test('email outage leaves enquiry received and scheduled retry delivers once',async()=>{
  f.options.failMail=true;const r=await initial();assert.equal(r.status,200);assert.equal((await records()).length,1);assert.equal(f.mail.length,0);
  assert.equal((await f.pg.query('SELECT state FROM intake_journey_notifications')).rows[0].state,'Failed');
  f.options.failMail=false;assert.equal(await f.retry(),1);assert.equal(f.mail.length,1);assert.equal(await f.retry(),0);
});
test('finish-here email link does not start the optional assessment or send another staff notification',async()=>{
  const r=await initial();const result=await f.call('?draft=email-link',{token:r.draft.token});
  assert.equal(result.status,200);assert.equal(result.emailSent,true);assert.equal((await records())[0].raw_payload.initialEnquiryStage,'Initial enquiry received');
  assert.equal(f.mail.length,2);assert.match(f.mail[1].message.subject,/Continue your Turner Hopkins assessment/);
});
test('an enquiry UUID or payload field cannot attach an unrelated draft to a record',async()=>{
  const r=await initial();const result=await f.call('?draft=save',{token:f.token(),step:6,payload:{...f.basic,submittedIntakeId:r.intakeId,intakeJourney:'two-stage',occupation:'Unrelated'}});
  assert.equal(result.status,410);assert.equal((await records())[0].raw_payload.occupation,'');
});
test('archived enquiries cannot be overwritten by a public continuation',async()=>{
  const r=await initial();await f.pg.query("UPDATE intake_enquiries SET status='Archived' WHERE id=$1",[r.intakeId]);
  assert.equal((await f.call('?draft=save',{token:r.draft.token,payload:{...f.basic,occupation:'Do not overwrite'}})).status,409);
  assert.equal((await records())[0].raw_payload.occupation,'');
});
test('existing contact forms and legacy assessment links remain supported',async()=>{
  const contact=await f.call('',{payload:{...f.basic,formType:'contact'}});assert.equal(contact.status,200);
  const legacy=await f.call('?draft=save',{step:5,payload:f.basic});assert.equal(legacy.status,200);
  const submitted=await f.call('',{resumeToken:legacy.draft.token,payload:f.basic});assert.equal(submitted.status,200);
  assert.equal((await records()).length,2);assert.equal((await records()).filter(row=>row.raw_payload.formType==='contact').length,1);
});
test('a delayed older autosave cannot overwrite newer answers from the same page',async()=>{
  const r=await initial(),saveSession='synthetic-browser-session';
  await f.call('?draft=save',{token:r.draft.token,step:6,saveSession,saveSequence:2,payload:{...f.basic,occupation:'Newest answer'}});
  const older=await f.call('?draft=save',{token:r.draft.token,step:4,saveSession,saveSequence:1,payload:{...f.basic,occupation:'Older answer'}});
  assert.equal(older.status,200);assert.equal((await records())[0].raw_payload.occupation,'Newest answer');assert.equal((await draft()).raw_payload.occupation,'Newest answer');assert.equal((await records())[0].raw_payload.assessmentCurrentStep,6);
});
