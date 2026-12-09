/* Shared, pure agreement content rules for the Studio and CRM backend. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.THIS_AGREEMENT_ADVISER_CONTENT=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const VERSION='adviser-team-2026-12-v1';
  const MEMBERS=[
    {id:'53b3ffa2-cb91-454e-a560-e6726bbaec2f',name:'Darrell Enright'},
    {id:'f3b64ba0-fb85-456d-833c-550139783cf7',name:'Nadia Herbst'},
    {id:'ea8d51b3-27ae-428b-986f-ea126d9bf348',name:'Paul Janssen'}
  ];
  const SERVICE_INTRO='<p>Your assigned licensed immigration adviser remains responsible for coordinating the agreed work. You may also be contacted by, and receive immigration advice from, the other licensed immigration advisers listed below as part of our team approach.</p>';
  const SUPPORT='<p>You may also deal with members of our support team. Support staff can collect information, arrange documents and assist with administration, but they do not provide immigration advice.</p>';
  const OUTSIDE_TEAM='<p>If an adviser outside the team listed in this agreement is to provide immigration advice, we will identify that adviser and their licence number in writing and record any required change to this agreement before they provide that advice.</p>';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const clone=value=>JSON.parse(JSON.stringify(value));
  function team(advisers=[]){return MEMBERS.map(member=>{
    const row=advisers.find(a=>String(a.id)===member.id)||advisers.find(a=>String(a.name||'').trim().toLowerCase()===member.name.toLowerCase())||{};
    return {id:member.id,name:row.name||member.name,licence:String(row.licence||row.license||row.liaLicence||row.lia_licence||'').trim(),active:row.active!==false&&Boolean(row.id||row.name)};
  });}
  function eligible(value={}){
    return ['Draft','Ready'].includes(value.status||'Draft')&&!value.sentAt&&!value.issuedAt&&!value.issued_at&&!value.acceptedAt&&!value.accepted_at&&!value.acceptedBy
      &&!(Array.isArray(value.signatories)?value.signatories:[]).some(s=>['Sent','Viewed','Partially signed','Accepted'].includes(s.status)||s.acceptedAt||s.signatureData);
  }
  function teamMarkup(members){return '<div class="agreement-adviser-team"><p><strong>Our licensed immigration adviser team</strong></p><ul>'+members.map(a=>'<li><strong>'+esc(a.name)+'</strong> — IAA licence number '+esc(a.licence||'not recorded')+'</li>').join('')+'</ul>'+OUTSIDE_TEAM+'</div>';}
  function serviceBody(html,members){
    let body=String(html||'');
    body=body.replace(/<div\b[^>]*class=["']agreement-adviser-team["'][^>]*>[\s\S]*?<\/div>/gi,'');
    body=body.replace(/<p\b[^>]*>[\s\S]*?<\/p>/gi,p=>{
      if(p.includes('The licensed immigration adviser named in this agreement is the adviser engaged to provide immigration advice for the agreed matter.'))return SERVICE_INTRO;
      if(p.includes('You may receive advice from more than one licensed immigration adviser within Turner Hopkins Services Limited'))return SERVICE_INTRO;
      return p;
    });
    if(!body.includes('You may also be contacted by, and receive immigration advice from,'))body=SERVICE_INTRO+body;
    if(!body.trim())body=SERVICE_INTRO+SUPPORT;
    if(!body.includes('Support staff can collect information'))body+=SUPPORT;
    return body.trim()+teamMarkup(members);
  }
  function upgradeDraft(value={},advisers=[]){
    const next=clone(value);
    if(!eligible(next)||!Array.isArray(next.sections)||!next.sections.length)return next;
    const members=team(advisers);
    let service=next.sections.find(s=>s.id==='service');
    if(!service){service={id:'service',title:'Service details',note:'Adviser responsibility and team involvement.',enabled:true,numberMode:'auto',body:''};const index=next.sections.findIndex(s=>s.id==='important');next.sections.splice(index<0?next.sections.length:index,0,service);}
    service.body=serviceBody(service.body,members);service.enabled=true;
    const authorisation=next.sections.find(s=>s.id==='authorisation');
    if(authorisation)authorisation.body=String(authorisation.body||'').replace('written authority for the licensed immigration adviser named in this agreement','written authority for the licensed immigration advisers named in this agreement');
    if(next.acceptanceText)next.acceptanceText=String(next.acceptanceText).replace('authorise the licensed immigration adviser named in this agreement','authorise the licensed immigration advisers named in this agreement');
    if(next.adviserPresentationVersion!==VERSION)next.clientChecked=false;
    next.adviserPresentationVersion=VERSION;next.adviserTeam=members;
    return next;
  }
  function upgradeMaster(value,advisers=[]){
    if(!value||typeof value!=='object')return value;
    const next=clone(value),doc=next.docs?.agreement;
    if(!doc||!Array.isArray(doc.blocks))return next;
    let service=doc.blocks.find(b=>b.id==='service');
    if(!service){service={id:'service',title:'Service details',enabled:true,html:''};const index=doc.blocks.findIndex(b=>b.id==='important');doc.blocks.splice(index<0?doc.blocks.length:index,0,service);}
    service.html=serviceBody(service.html??service.templateHtml??'',team(advisers));service.enabled=true;
    const authorisation=doc.blocks.find(b=>b.id==='authorisation');
    if(authorisation)authorisation.html=String(authorisation.html??authorisation.templateHtml??'').replace('written authority for the licensed immigration adviser named in this agreement','written authority for the licensed immigration advisers named in this agreement');
    next.adviserPresentationVersion=VERSION;return next;
  }
  function teamProblems(value={}){if(value.adviserPresentationVersion!==VERSION)return[];return (value.adviserTeam||[]).flatMap(a=>!a.active?['Confirm '+a.name+' is an active adviser in the CRM.']:!a.licence?['Add the IAA licence number for '+a.name+' in the adviser profile.']:[]);}
  return {VERSION,MEMBERS,SERVICE_INTRO,SUPPORT,eligible,team,serviceBody,upgradeDraft,upgradeMaster,teamProblems};
});
