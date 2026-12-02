export const DIRECTED='directed';
export const VISITOR='visitor';
export const UNSURE='unknown';
export const entryPayload=record=>record?.rawPayload || record?.payload || record?.raw_payload || record || {};

export function assessmentEntryLabel(record={}) {
  const payload=entryPayload(record);
  if(payload.assessmentEntryMode===DIRECTED)return payload.assessmentCompletedAt || payload.initialEnquiryStage==='Further assessment completed' ? 'Directed assessment — submitted' : 'Directed assessment — in progress';
  return payload.assessmentEntryMode===VISITOR?'Website enquiry':'';
}

export function invitingAdviserLabel(record={}) {
  const payload=entryPayload(record);
  if(payload.assessmentEntryMode!==DIRECTED)return '';
  return payload.invitedByAdviserId===UNSURE?'Inviting adviser not known':`Invited by ${payload.invitedByAdviserName || 'adviser'}`;
}

export function matchesAssessmentEntry(record,mode='all',inviter='all') {
  const payload=entryPayload(record);
  if(mode!=='all' && (mode==='earlier' ? Boolean(payload.assessmentEntryMode) : payload.assessmentEntryMode!==mode))return false;
  return inviter==='all' || (payload.assessmentEntryMode===DIRECTED && payload.invitedByAdviserId===inviter);
}

export function invitingAdviserOptions(records=[]) {
  const names=new Map();
  for(const record of records) {
    const payload=entryPayload(record);
    if(payload.assessmentEntryMode===DIRECTED && payload.invitedByAdviserId)names.set(payload.invitedByAdviserId,payload.invitedByAdviserId===UNSURE?'Not sure / not recorded':payload.invitedByAdviserName || 'Previously recorded adviser');
  }
  return [...names].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name));
}

export async function resolveAssessmentEntry(db,input={}) {
  if(input.assessmentEntryMode!==DIRECTED)return {assessmentEntryMode:VISITOR};
  const id=String(input.invitedByAdviserId || '').trim();
  if(id===UNSURE)return {assessmentEntryMode:DIRECTED,invitedByAdviserId:UNSURE,invitedByAdviserName:'Not sure',invitationReportedBy:'Applicant'};
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))throw Object.assign(new Error('Please choose the adviser who invited you, or select I’m not sure.'),{statusCode:400});
  const [adviser]=await db.sql`SELECT id,name FROM advisers WHERE id=${id} AND active=TRUE LIMIT 1`;
  if(!adviser)throw Object.assign(new Error('That adviser is no longer on the active list. Please return to the opening question and choose I’m not sure.'),{statusCode:400});
  return {assessmentEntryMode:DIRECTED,invitedByAdviserId:String(adviser.id),invitedByAdviserName:String(adviser.name || 'Adviser').slice(0,160),invitationReportedBy:'Applicant'};
}
