export const AGREEMENT_VIEWS = [
  {id:'drafts',title:'Drafts',description:'Prepare and review agreements before issue.'},
  {id:'waiting',title:'Awaiting acceptance',description:'Sent agreements, with the longest wait first.'},
  {id:'completed',title:'Completed',description:'Accepted electronically or recorded as completed externally.'},
  {id:'closed',title:'Closed',description:'Cancelled, declined, superseded and archived records.'},
  {id:'all',title:'All agreements',description:'Search the complete agreement register.'},
];
const DRAFTS=['Draft','Ready'],WAITING=['Sent','Viewed','Partially signed'];
const COMPLETED=['Accepted','Completed externally'],CLOSED=['Cancelled','Declined','Superseded','Archived'];
export const AGREEMENT_STATUSES=[...DRAFTS,...WAITING,...COMPLETED,...CLOSED];
const compareDates=(a,b,descending=false)=>a===null?(b===null?0:1):b===null?-1:descending?b-a:a-b;
const date=value=>{if(!value)return null;const time=Date.parse(value);return Number.isFinite(time)?time:null;};
const nzDay=time=>new Intl.DateTimeFormat('en-NZ',{timeZone:'Pacific/Auckland',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(time)).filter(p=>p.type!=='literal').reduce((a,p)=>({...a,[p.type]:p.value}),{});
export function agreementPhase(record={}){
  const status=record.status||'Draft';
  return DRAFTS.includes(status)?'drafts':WAITING.includes(status)?'waiting':COMPLETED.includes(status)?'completed':CLOSED.includes(status)?'closed':'other';
}
export function normaliseAgreementView(value){return AGREEMENT_VIEWS.some(v=>v.id===value)?value:value==='completed'?'completed':'drafts';}
export function signingProgress(record={}){
  const people=(record.signatories||[]).filter(p=>p&&p.required!==false);
  if(!people.length)return null;
  const signed=people.filter(p=>p.status==='Accepted'||p.acceptedAt).length;
  const manual=record.manualStatus&&(record.manualStatus.recordedAt||record.manualStatus.signerName||record.manualStatus.signedDate||record.manualStatus.note);
  return {signed,total:people.length,text:`${signed} of ${people.length} ${manual?'electronically signed':'signed'}`};
}
export function canContinueAgreement(record={}){
  return DRAFTS.includes(record.status||'Draft')&&!record.issuedAt&&!record.acceptedAt&&!record.manualStatus
    &&!record.studioState?.sentAt&&!record.studioState?.acceptedAt
    &&!(record.signatories||[]).some(p=>p&&(p.acceptedAt||p.signatureData||['Sent','Viewed','Partially signed','Accepted'].includes(p.status)));
}
export function canDeleteAgreementDraft(record={}){
  return canContinueAgreement(record)&&!(record.signatories||[]).some(p=>p&&(p.acceptedAt||p.signatureData||['Sent','Viewed','Partially signed','Accepted'].includes(p.status)));
}
export function agreementActivityDate(record={}){
  return agreementPhase(record)==='completed'?(record.acceptedAt||record.manualStatus?.signedDate||record.manualStatus?.recordedAt||record.updatedAt||record.createdAt):(record.updatedAt||record.createdAt);
}
export function agreementWaitingSince(record={}){return record.issuedAt||record.studioState?.sentAt||'';}
export function agreementAgeLabel(record={},now=Date.now()){
  const since=agreementWaitingSince(record),time=date(since);
  if(agreementPhase(record)!=='waiting'||time===null)return '';
  const today=nzDay(now),sent=nzDay(time);
  const day=value=>Date.UTC(+value.year,+value.month-1,+value.day);
  const days=Math.floor((day(today)-day(sent))/86400000);
  if(days<0)return 'Sent date needs review';
  return days===0?'Sent today':`Sent ${days} ${days===1?'day':'days'} ago`;
}
export function agreementRows(records=[],{clients=[],intakes=[],advisers=[],typeLabel=x=>x||'Other immigration matter',intakeName=x=>[x.firstName,x.lastName].filter(Boolean).join(' ')}={}){
  const clientMap=new Map(clients.map(x=>[x.id,x])),intakeMap=new Map(intakes.map(x=>[x.id,x])),adviserMap=new Map(advisers.map(x=>[x.id,x]));
  return records.map(record=>{
    const client=clientMap.get(record.clientId),intake=intakeMap.get(record.intakeId);
    const snapshot=record.studioState?.state||record.studioState||{};
    const subject=(client?[client.firstName,client.lastName].filter(Boolean).join(' '):intake?intakeName(intake):record.standaloneLabel)||snapshot.client?.clientName||record.recipientEmail||record.title||'Unnamed agreement';
    const adviserId=record.adviserId||client?.primaryAdviserId||intake?.assignedAdviserId||snapshot.client?.adviserId||'';
    const adviser=adviserMap.get(adviserId);
    const adviserName=adviser?.name||snapshot.client?.adviserName||'Unassigned';
    const email=record.recipientEmail||client?.email||intake?.email||snapshot.client?.clientEmail||'';
    const source=record.clientId?'client':record.intakeId?'intake':'standalone';
    const sourceLabel={client:'Client record',intake:'Intake form',standalone:'Standalone'}[source];
    const type=typeLabel(record.appType),phase=agreementPhase(record);
    let titleDetail=String(record.title||'').trim();
    if(titleDetail.toLowerCase().startsWith(subject.toLowerCase())&&/^[\s—–:-]/.test(titleDetail.slice(subject.length)))titleDetail=titleDetail.slice(subject.length).replace(/^[\s—–:-]+/,'');
    const titleKey=value=>String(value).toLowerCase().replace(/\([^)]*\)/g,'').replace(/\bagreement\b/g,'').replace(/\s+/g,' ').trim();
    if([type,subject].some(x=>titleKey(x)===titleKey(titleDetail)))titleDetail='';
    const haystack=[subject,email,record.title,type,record.status||'Draft',adviserName,client?.matterRef,snapshot.client?.matterRef,...(record.signatories||[]).flatMap(p=>[p.name,p.email])].filter(Boolean).join(' ').toLocaleLowerCase('en-NZ');
    return {record,id:record.id,subject,titleDetail,email,adviserId,adviserName,source,sourceLabel,type,phase,haystack,activityDate:agreementActivityDate(record),waitingSince:agreementWaitingSince(record)};
  });
}
export function filterAgreementRows(rows,{query='',view='drafts',source='all',adviser='all',status='all',year='all',sort='activity'}={}){
  const tokens=query.trim().toLocaleLowerCase('en-NZ').split(/\s+/).filter(Boolean);
  const filtered=rows.filter(row=>{
    if(view!=='all'&&row.phase!==view)return false;
    if(source!=='all'&&row.source!==source)return false;
    if(adviser!=='all'&&(adviser==='unassigned'?Boolean(row.adviserId):row.adviserId!==adviser))return false;
    if(status!=='all'&&(row.record.status||'Draft')!==status)return false;
    if(year!=='all'){
      const time=date(row.activityDate);if(time===null||nzDay(time).year!==year)return false;
    }
    return tokens.every(token=>row.haystack.includes(token));
  });
  return filtered.sort((a,b)=>{
    let result=0;
    if(sort==='name')result=a.subject.localeCompare(b.subject,'en-NZ',{sensitivity:'base'});
    else if(sort==='waiting'){
      // Unknown sent dates follow dated waiting records; no fabricated send date.
      const at=a.phase==='waiting'?date(a.waitingSince):null,bt=b.phase==='waiting'?date(b.waitingSince):null;
      result=compareDates(at,bt);
    }else if(sort==='oldest')result=compareDates(date(a.record.createdAt),date(b.record.createdAt));
    else result=compareDates(date(a.activityDate),date(b.activityDate),true);
    return (Number.isFinite(result)&&result!==0?result:0)||a.subject.localeCompare(b.subject,'en-NZ')||String(a.id).localeCompare(String(b.id));
  });
}
export function agreementViewCounts(rows){return Object.fromEntries(AGREEMENT_VIEWS.map(v=>[v.id,v.id==='all'?rows.length:rows.filter(r=>r.phase===v.id).length]));}

export function mergeAgreementSnapshot(current,snapshot){
  return {...current,
    // The register title was chosen when the draft was created. Studio supplies
    // a generic title on save; keep the user's label so drafts stay distinguishable.
    title:current.title||snapshot.title,
    appType:snapshot.appType||current.appType,status:snapshot.status||current.status,
    recipientEmail:snapshot.recipientEmail||current.recipientEmail,
    adviserId:snapshot.adviserId||current.adviserId||'',
    studioState:snapshot.studioState||current.studioState||{},
    templateVersion:snapshot.templateVersion||current.templateVersion||{},
  };
}
