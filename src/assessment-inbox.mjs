// Display rules only. Never merge by email or change a saved enquiry/draft.
export const assessmentPayload=r=>r?.rawPayload||r?.payload||r?.raw_payload||{};
export const linkedAssessmentId=d=>String(d?.submittedIntakeId||d?.submitted_intake_id||'');
const isContact=r=>{const p=assessmentPayload(r);return String(p.formType||'').toLowerCase()==='contact'||String(p.submittedVia||'').toLowerCase().includes('contact form');};
const closed=r=>['Archived','Spam / Duplicate'].includes(r?.status);
const enquiryOnlyDraft=d=>{const p=assessmentPayload(d);return p.intakeJourney==='two-stage'&&p.initialEnquiryStage==='Initial enquiry received'&&p.assessmentEntryMode!=='directed'&&Number(d.progressPercent||d.progress_percent||p.assessmentProgressPercent||0)<=0;};
export function assessmentSubmitted(r){const p=assessmentPayload(r);return Boolean(p.assessmentCompletedAt||p.initialEnquiryStage==='Further assessment completed');}
export function assessmentPhase(r,drafts=[]){
  if(isContact(r))return 'contact';
  if(assessmentSubmitted(r))return 'submitted';
  const p=assessmentPayload(r);
  if(p.assessmentEntryMode==='directed')return 'progress';
  if(p.initialEnquiryStage==='Initial enquiry received')return drafts.some(d=>d.status==='Draft'&&linkedAssessmentId(d)===String(r.id)&&!enquiryOnlyDraft(d))?'progress':'initial';
  if(p.intakeJourney||p.initialEnquiryStage==='Further assessment started'||p.status==='Draft')return 'progress';
  if(drafts.some(d=>d.status==='Draft'&&linkedAssessmentId(d)===String(r.id)))return 'progress';
  // Before the two-stage flow, intake records were created only on submission.
  return 'submitted';
}
export function assessmentInbox(records=[],drafts=[],scope='all'){
  const byId=new Map(records.map(r=>[String(r.id),r]));
  const inScope=r=>!scope||scope==='all'||!r?.assignedAdviserId||r.assignedAdviserId===scope;
  const active=records.filter(r=>!closed(r)&&!isContact(r)&&inScope(r));
  const currentDrafts=drafts.filter(d=>{
    if(d.status!=='Draft')return false;
    const parent=byId.get(linkedAssessmentId(d));
    if(parent&&(closed(parent)||assessmentSubmitted(parent)))return false;
    if(!inScope(parent||d))return false;
    const p=assessmentPayload(d);
    // A visitor who only sent an initial enquiry has not started the assessment.
    if(enquiryOnlyDraft(d))return false;
    return true;
  });
  const submitted=active.filter(r=>assessmentPhase(r,drafts)==='submitted');
  const initial=active.filter(r=>assessmentPhase(r,drafts)==='initial');
  const progressing=active.filter(r=>assessmentPhase(r,drafts)==='progress');
  const represented=new Set(currentDrafts.map(linkedAssessmentId).filter(Boolean));
  const unlinkedProgress=progressing.filter(r=>!represented.has(String(r.id)));
  const all=records.filter(r=>r.status!=='Archived'&&!isContact(r)&&inScope(r));
  return {submitted,initial,all,drafts:currentDrafts,unlinkedProgress,inProgressCount:currentDrafts.length+unlinkedProgress.length};
}
export function assessmentReceivedAt(r){const p=assessmentPayload(r);return p.assessmentCompletedAt||r.createdAt||r.created_at||'';}
