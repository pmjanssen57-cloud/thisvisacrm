export const AUTO_REPLY_KINDS = {
  contact: {label:'Contact form',channel:'contact',key:'contact_receipt',subject:'We have received your enquiry',text:'Thank you for contacting Turner Hopkins Immigration Specialists. We have received your enquiry.'},
  initial: {label:'Initial enquiry',channel:'contact',key:'initial_enquiry_receipt',subject:'We have received your initial enquiry',text:'Thank you for your initial enquiry to Turner Hopkins Immigration Specialists. Your contact details and enquiry are with our team. If you also complete the optional assessment, we will send a separate confirmation when it is submitted.'},
  assessment: {label:'Full immigration assessment',channel:'intake',key:'assessment_receipt',subject:'We have received your immigration assessment',text:'Thank you for completing your Turner Hopkins immigration assessment. We have received your submission. Our team will review the information and contact you about the next steps.'},
  employer: {label:'Employer questionnaire',channel:'intake',key:'employer_questionnaire_receipt',subject:'We have received your employer questionnaire',text:'Thank you for completing the employer accreditation questionnaire for {{organisation}}. We have received your submission and will review the information provided.'},
  seminar: {label:'Seminar registration',channel:'seminar',key:'seminar_registration_receipt',subject:'We have received your seminar registration',text:'Thank you for registering your interest in {{seminarTitle}}. We have received your registration. Our team will review it and send a separate email confirming your place and any joining details. This receipt does not yet confirm a place at the seminar.'},
};
export const AUTO_REPLY_TEMPLATES=Object.values(AUTO_REPLY_KINDS).map(k=>({key:k.key,name:`Automatic receipt — ${k.label}`,description:'Client acknowledgement. The current office response / leave message is added automatically.',subject:k.subject,bodyText:`Hi {{firstName}},\n\n${k.text}`,placeholders:['firstName','seminarTitle','organisation']}));
export const DEFAULT_AUTO_REPLY_SETTINGS={enabled:true,channels:{contact:true,intake:true,seminar:true},replyToEmail:'immigration@turnerhopkins.co.nz',normalMessage:'Our team will be in touch within one business day.',leavePeriods:[]};
export const validReplyEmail=value=>typeof value==='string'&&value.length<=254&&/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value);
export function validOfficeDate(value){return /^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;}
export function nzOfficeDate(now=new Date()){return new Intl.DateTimeFormat('en-CA',{timeZone:'Pacific/Auckland',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));}
export function nzOfficeTime(now=new Date()){return new Intl.DateTimeFormat('en-GB',{timeZone:'Pacific/Auckland',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(now));}
export function normaliseAutoReplySettings(value={}){
  const d=DEFAULT_AUTO_REPLY_SETTINGS;
  return {enabled:value.enabled!==false,channels:Object.fromEntries(Object.keys(d.channels).map(k=>[k,value.channels?.[k]!==false])),replyToEmail:String(value.replyToEmail??d.replyToEmail).trim().toLowerCase(),normalMessage:String(value.normalMessage??d.normalMessage).trim().slice(0,2000),leavePeriods:(Array.isArray(value.leavePeriods)?value.leavePeriods:[]).map((p,i)=>({id:String(p.id||`leave-${i}`),label:String(p.label||'Office leave').trim().slice(0,120),startDate:String(p.startDate||''),startTime:String(p.startTime||'00:00'),returnDate:String(p.returnDate||''),message:String(p.message||'').trim().slice(0,2000)}))};
}
export function validateAutoReplySettings(value){
  const s=normaliseAutoReplySettings(value);
  if(!validReplyEmail(s.replyToEmail))throw Error('Add one valid team email address for client replies.');
  if(!s.normalMessage)throw Error('Add the usual response message.');
  if(s.leavePeriods.length>30)throw Error('Keep up to 30 dated leave periods.');
  const periods=[...s.leavePeriods].sort((a,b)=>a.startDate.localeCompare(b.startDate));
  for(let i=0;i<periods.length;i++){
    const p=periods[i];
    if(!validOfficeDate(p.startDate)||!validOfficeDate(p.returnDate)||p.returnDate<=p.startDate)throw Error('Each leave period needs a valid first day away and a later return date.');
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.startTime))throw Error('Choose a valid New Zealand start time for each leave period.');
    if(i&&p.startDate<periods[i-1].returnDate)throw Error('Leave periods must not overlap. The return date is the first day back.');
  }
  return {...s,leavePeriods:periods};
}
export function officeResponse(settings={},day=nzOfficeDate(),time=nzOfficeTime()){
  const s=normaliseAutoReplySettings(settings);
  const period=s.leavePeriods.find(p=>validOfficeDate(p.startDate)&&validOfficeDate(p.returnDate)&&`${p.startDate}T${p.startTime}`<=`${day}T${time}`&&day<p.returnDate);
  const format=date=>new Intl.DateTimeFormat('en-NZ',{day:'numeric',month:'long',year:'numeric',timeZone:'Pacific/Auckland'}).format(new Date(date+'T00:00:00Z'));
  const start=period?(period.startTime==='12:00'?'midday on ':period.startTime==='00:00'?'':`${period.startTime} (NZ time) on `)+format(period.startDate):'';
  return period?{period,message:[`Our office is closed from ${start}. We return on ${format(period.returnDate)}.`,period.message||'Responses may be delayed until after we return.'].join('\n\n')}:{period:null,message:s.normalMessage};
}
export function autoReplyEnabled(settings,kind){const s=normaliseAutoReplySettings(settings);return Boolean(AUTO_REPLY_KINDS[kind]&&s.enabled&&s.channels[AUTO_REPLY_KINDS[kind].channel]);}
const escape=value=>String(value||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function buildAutoReply({kind,context={},settings={},template={},now=new Date(),day=nzOfficeDate(now),time=nzOfficeTime(now)}){
  const definition=AUTO_REPLY_KINDS[kind];if(!definition)throw Error('Unknown form receipt.');
  const fallback=AUTO_REPLY_TEMPLATES.find(t=>t.key===definition.key);
  const values={firstName:String(context.firstName||'there').trim().slice(0,160),organisation:String(context.organisation||'your organisation').trim().slice(0,300),seminarTitle:String(context.seminarTitle||'our immigration seminar').trim().slice(0,300)};
  const merge=(text,html=false)=>String(text||'').replace(/{{\s*([a-zA-Z0-9_.-]+)\s*}}/g,(_,key)=>html?escape(values[key]||''):values[key]||'');
  const subject=merge(template.subject||fallback.subject).replace(/[\r\n]+/g,' ').slice(0,240);
  const office=officeResponse(settings,day,time),main=merge(template.bodyText||fallback.bodyText);
  const signoff='Kind regards,\nTurner Hopkins Immigration Specialists';
  const bodyText=[main,office.message,signoff].join('\n\n');
  // Plain text edits are escaped. Rich template edits pass through the CRM's existing sanitiser.
  const mainHtml=template.bodyHtml?merge(template.bodyHtml,true):escape(main).replace(/\n/g,'<br>');
  const html=`<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#173b39;max-width:640px"><p style="font-weight:bold;color:#003736">Turner Hopkins Immigration Specialists</p><div>${mainHtml}</div><div style="margin:22px 0;padding:16px;background:#eff8f4;border-left:3px solid #55d9a0">${escape(office.message).replace(/\n/g,'<br>')}</div><p>${escape(signoff).replace(/\n/g,'<br>')}</p></div>`;
  return {subject,bodyText,html,replyToEmail:normaliseAutoReplySettings(settings).replyToEmail,leaveActive:Boolean(office.period)};
}
