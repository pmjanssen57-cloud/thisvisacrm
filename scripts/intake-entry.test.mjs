import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {createIntakeFixture} from './intake-test-fixture.mjs';
import {assessmentEntryLabel,invitingAdviserLabel,matchesAssessmentEntry,invitingAdviserOptions} from '../netlify/functions/_intake-entry.mjs';
let f;
const alex='00000000-0000-4000-8000-000000000011',morgan='00000000-0000-4000-8000-000000000012',former='00000000-0000-4000-8000-000000000013';
before(async()=>{f=await createIntakeFixture();});after(async()=>{await f.close();});
beforeEach(async()=>{await f.reset();await f.pg.exec("UPDATE advisers SET active=TRUE WHERE name<>'Former Adviser'");});
const directed=(changes={},token)=>f.call('?journey=initial',{token:token||f.token(),payload:{...f.basic,helpNeeded:'',assessmentEntryMode:'directed',invitedByAdviserId:alex,invitedByAdviserName:'A client must not set this name',...changes}});
const record=async()=> (await f.pg.query('SELECT * FROM intake_enquiries ORDER BY created_at')).rows[0];

test('the public adviser list contains only active IDs and names',async()=>{
  const result=await f.getAdvisers();assert.equal(result.status,200);assert.deepEqual(result.advisers,[{id:alex,name:'Alex Adviser'},{id:morgan,name:'Morgan Adviser'}]);assert(!JSON.stringify(result).includes('private-'));assert(!JSON.stringify(result).includes('Former Adviser'));
});
test('directed assessment captures inviter and starts without an enquiry message',async()=>{
  const result=await directed();assert.equal(result.status,200);const row=await record();
  assert.equal(row.raw_payload.assessmentEntryMode,'directed');assert.equal(row.raw_payload.invitedByAdviserId,alex);assert.equal(row.raw_payload.invitedByAdviserName,'Alex Adviser');assert.equal(row.raw_payload.invitationReportedBy,'Applicant');assert.equal(row.raw_payload.initialEnquiryStage,'Further assessment started');assert.equal(row.assigned_adviser_id,null);
  assert.match(f.mail[0].message.subject,/Directed assessment started/);assert.match(JSON.stringify(f.mail[0]),/Alex Adviser/);
});
test('unknown adviser remains a usable directed route',async()=>{
  const result=await directed({invitedByAdviserId:'unknown'});assert.equal(result.status,200);assert.equal((await record()).raw_payload.invitedByAdviserName,'Not sure');
});
test('inactive, invented and missing advisers are rejected before any record is written',async()=>{
  for(const id of [former,'00000000-0000-4000-8000-000000000099','invalid',''])assert.equal((await directed({invitedByAdviserId:id})).status,400);
  assert.equal((await f.pg.query('SELECT count(*)::int AS n FROM intake_enquiries')).rows[0].n,0);
});
test('directed checkpoint still requires name, email, goal and consent',async()=>{
  for(const patch of [{firstName:''},{email:'bad'},{targetPathway:''},{consentToContact:false},{privacyAcknowledged:false}])assert.equal((await directed(patch)).status,400);
});
test('autosaves and completion retain frozen inviter tags, with the same record and two notifications',async()=>{
  const result=await directed();
  const saved=await f.call('?draft=save',{token:result.draft.token,step:6,payload:{...f.basic,assessmentEntryMode:'visitor',invitedByAdviserId:morgan,invitedByAdviserName:'Overwritten',occupation:'Engineer'}});
  assert.equal(saved.status,200);assert.equal((await record()).raw_payload.invitedByAdviserId,alex);
  const finished=await f.call('',{resumeToken:result.draft.token,payload:f.basic});assert.equal(finished.intakeId,result.intakeId);assert.equal((await record()).raw_payload.assessmentEntryMode,'directed');assert.match(f.mail[1].message.subject,/Directed assessment submitted/);assert.equal(f.mail.length,2);assert.equal((await f.pg.query('SELECT count(*)::int AS n FROM intake_enquiries')).rows[0].n,1);
});
test('a saved assessment keeps its inviter if that adviser later becomes inactive',async()=>{
  const token=f.token(),result=await directed({},token);await f.pg.query('UPDATE advisers SET active=FALSE WHERE id=$1',[alex]);
  const resumed=await f.call('?draft=resume',{token:result.draft.token});assert.equal(resumed.status,200);assert.equal(resumed.draft.payload.invitedByAdviserName,'Alex Adviser');
  const retry=await directed({},token);assert.equal(retry.intakeId,result.intakeId);assert.equal(f.mail.length,1);
});
test('ordinary visitors retain the existing enquiry validation and receive an origin tag',async()=>{
  const missing=await f.call('?journey=initial',{token:f.token(),payload:{...f.basic,helpNeeded:''}});assert.equal(missing.status,400);
  const result=await f.call('?journey=initial',{token:f.token(),payload:f.basic});assert.equal(result.status,200);assert.equal((await record()).raw_payload.assessmentEntryMode,'visitor');assert.equal((await record()).raw_payload.invitedByAdviserId,undefined);assert.match(f.mail[0].message.subject,/Initial enquiry received/);
});

async function seedEarlier({journey=false,step=6}={}) {
  const token=f.token(),hash=crypto.createHash('sha256').update(token).digest('hex');
  const payload={...f.basic,occupation:'Previously saved occupation',previousWorkHistory:'Existing answer kept',children:[{id:'child-1',fullName:'Saved child'}],legacyField:'Do not discard',...(journey?{intakeJourney:'two-stage',initialEnquiryStage:'Further assessment started',initialEnquiry:{...f.basic}}:{})};
  const uploads={applicantCv:{kind:'applicantCv',fileName:'existing-cv.pdf',blobKey:'saved-legacy-cv',fileSize:24,fileType:'application/pdf'}};
  f.files.set('saved-legacy-cv',Buffer.from('Synthetic existing file'));
  let intakeId=null;
  if(journey){const rows=await f.pg.query('INSERT INTO intake_enquiries(applicant_first_name,applicant_last_name,email,raw_payload) VALUES($1,$2,$3,$4::jsonb) RETURNING id',[f.basic.firstName,f.basic.lastName,f.basic.email,JSON.stringify({...payload,intakeUploads:uploads})]);intakeId=rows.rows[0].id;}
  const rows=await f.pg.query("INSERT INTO intake_drafts(resume_token_hash,applicant_first_name,applicant_last_name,email,current_step,progress_percent,raw_payload,uploaded_files,submitted_intake_id,expires_at) VALUES($1,$2,$3,$4,$5,71,$6::jsonb,$7::jsonb,$8,NOW()+INTERVAL '17 days') RETURNING *",[hash,f.basic.firstName,f.basic.lastName,f.basic.email,step,JSON.stringify(payload),JSON.stringify(uploads),intakeId]);
  return {token,payload,uploads,row:rows.rows[0],intakeId};
}
test('an earlier standalone incomplete resumes exactly, including step, expiry, unknown fields and CV',async()=>{
  const earlier=await seedEarlier(),result=await f.call('?draft=resume',{token:earlier.token});
  assert.equal(result.status,200);assert.deepEqual(result.draft.payload,earlier.payload);assert.equal(result.draft.currentStep,6);assert.equal(result.draft.uploads.applicantCv.blobKey,'saved-legacy-cv');assert.equal(result.draft.payload.assessmentEntryMode,undefined);
  const [after]=(await f.pg.query('SELECT * FROM intake_drafts WHERE id=$1',[earlier.row.id])).rows;assert.deepEqual(after,earlier.row);assert.equal(f.files.size,1);assert.equal(f.mail.length,0);
});
test('an earlier two-stage incomplete resumes and saves on the original record without an invitation tag',async()=>{
  const earlier=await seedEarlier({journey:true});const resumed=await f.call('?draft=resume',{token:earlier.token});assert.equal(resumed.status,200);assert.equal(resumed.draft.submittedIntakeId,earlier.intakeId);
  const saved=await f.call('?draft=save',{token:earlier.token,step:7,payload:{...earlier.payload,occupation:'Updated saved occupation'}});assert.equal(saved.status,200);assert.equal(saved.draft.payload.legacyField,'Do not discard');assert.equal(saved.draft.payload.assessmentEntryMode,undefined);assert.equal((await record()).id,earlier.intakeId);assert.equal((await record()).raw_payload.assessmentEntryMode,undefined);assert.equal((await record()).raw_payload.intakeUploads.applicantCv.blobKey,'saved-legacy-cv');
});
test('an earlier standalone draft can complete using its original continuation token and CV',async()=>{
  const earlier=await seedEarlier();const result=await f.call('',{resumeToken:earlier.token,payload:earlier.payload});assert.equal(result.status,200);assert.equal((await record()).raw_payload.intakeUploads.applicantCv.blobKey,'saved-legacy-cv');assert.equal((await record()).raw_payload.assessmentEntryMode,undefined);assert.equal(f.files.size,1);
});
test('an earlier initial-only two-stage draft retains its state and can continue',async()=>{
  const earlier=await seedEarlier({journey:true,step:2});await f.pg.query("UPDATE intake_drafts SET raw_payload=jsonb_set(raw_payload,'{initialEnquiryStage}','\"Initial enquiry received\"'::jsonb) WHERE id=$1",[earlier.row.id]);
  const result=await f.call('?draft=resume',{token:earlier.token});assert.equal(result.status,200);assert.equal(result.draft.payload.initialEnquiryStage,'Initial enquiry received');assert.equal(result.draft.payload.assessmentEntryMode,undefined);assert.equal(result.draft.submittedIntakeId,earlier.intakeId);
});
test('form origin and inviter filters keep earlier untagged forms visible by default',()=>{
  const old={rawPayload:{email:'old@example.test'}},direct={rawPayload:{assessmentEntryMode:'directed',invitedByAdviserId:alex,invitedByAdviserName:'Alex Adviser'}},visitor={rawPayload:{assessmentEntryMode:'visitor'}};
  assert(matchesAssessmentEntry(old));assert(matchesAssessmentEntry(old,'earlier'));assert(!matchesAssessmentEntry(old,'directed'));assert(matchesAssessmentEntry(direct,'directed',alex));assert(!matchesAssessmentEntry(direct,'directed',morgan));assert(matchesAssessmentEntry(visitor,'visitor'));
  assert.equal(assessmentEntryLabel(old),'');assert.equal(assessmentEntryLabel(direct),'Directed assessment — in progress');assert.equal(invitingAdviserLabel(direct),'Invited by Alex Adviser');assert.deepEqual(invitingAdviserOptions([old,direct,visitor]),[{id:alex,name:'Alex Adviser'}]);
});
test('all applied migration names and checksums match v0.18.24',()=>{
  const expected=JSON.parse(fs.readFileSync(new URL('./intake-migration-baseline.json',import.meta.url),'utf8')),current=new URL('../netlify/database/migrations/',import.meta.url);
  const names=fs.readdirSync(current).filter(x=>x.endsWith('.sql'));
  for(const name of Object.keys(expected))assert(names.includes(name),`Applied migration missing: ${name}`);
  const lastApplied=Object.keys(expected).reduce((highest,name)=>{const n=BigInt(name.split('_')[0]);return n>highest?n:highest;},0n);
  for(const name of names.filter(name=>!(name in expected)))assert(BigInt(name.split('_')[0])>lastApplied,`New migration is out of order: ${name}`);
  for(const [name,checksum] of Object.entries(expected))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(new URL(name,current))).digest('hex'),checksum,name);
});
