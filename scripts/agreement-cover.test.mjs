import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import content from '../public/agreement-adviser-content.js';

const source=fs.readFileSync(new URL('../public/agreement-studio.js',import.meta.url),'utf8');
const coverSource=source.slice(source.indexOf('function editorialCover84(){'),source.indexOf('function formatDate('));
const issueSource=source.slice(source.indexOf("if(message.type==='THIS_AGREEMENT_ISSUED'){"),source.indexOf("if(message.type==='THIS_AGREEMENT_ISSUE_FAILED'){"));
const materialise=source.slice(source.indexOf('function materialiseAgreement83('),source.indexOf('function bodyHtml('));
const types=vm.runInNewContext(source.slice(source.indexOf('const APP_TYPES='),source.indexOf('const PAGE_CONTENT_LIMIT='))+';APP_TYPES;');
function setup(extra={}){
  const state={status:'Draft',appType:'smc',client:{clientName:'Synthetic Cover Client',preparedDate:'2026-12-18'},template:{coverHeading:'AGREEMENT',coverSubtitle:types.smc.title},sections:[],scope:[],professionalFees:[],...structuredClone(extra)};
  let html='';
  const c=vm.createContext({state,crmAdvisers:[],window:{THIS_AGREEMENT_ADVISER_CONTENT:content},agreementCoverLogo84:'logo.png',legacyCover84:()=>'<article class="legacy-cover">Original cover</article>',isLockedIssuedStatus:s=>['Sent','Viewed','Partially signed','Accepted'].includes(s),esc:s=>String(s||''),fullClient:()=>state.client.clientName,currentType:()=>types[state.appType],formatDate:()=> '18 December 2026',agreementMerge83:s=>s,document:{querySelector:()=>null,body:{classList:{remove(){}}}},toast(){},message:{type:'THIS_AGREEMENT_ISSUED',agreementSet:{status:'Sent',issuedAt:'2026-12-18T01:00:00Z'}}});
  vm.runInContext(coverSource+materialise,c);
  c.renderAll=()=>{html=c.cover();};
  return {c,state,render:()=>{c.renderAll();return html;},issue:()=>{vm.runInContext(issueSource,c);return html;}};
}

test('issuing a newly rendered agreement keeps the same updated cover in the open editor',()=>{
  const x=setup(),before=x.render();assert.match(before,/cover84-heading/);
  assert.equal(x.issue(),before);assert.equal(x.state.status,'Sent');
  assert.equal(x.state.coverDesign84,'calm-editorial');
});

test('the issue snapshot, immediate print preview and reopened issued copy use the same design',()=>{
  const x=setup();const before=x.render(),snapshot=x.c.materialiseAgreement83(x.state);
  assert.equal(snapshot.coverDesign84,'calm-editorial');assert.equal(x.issue(),before);
  const reopened=setup({...JSON.parse(JSON.stringify(snapshot)),status:'Sent',sentAt:'2026-12-18T01:00:00Z'});
  assert.equal(reopened.render(),before);
});

test('all application categories retain the updated cover when a new or earlier draft is issued',()=>{
  for(const [appType,type] of Object.entries(types))for(const status of ['Draft','Ready']){
    const x=setup({appType,status,template:{coverHeading:'AGREEMENT',coverSubtitle:type.title}});
    const before=x.render();assert.match(before,/cover84-heading/);assert(before.includes(type.title));
    assert.equal(x.issue(),before,appType+' '+status);
  }
});

test('remembering the rendered design preserves custom wording, fees and deliberate empty lists',()=>{
  const x=setup({template:{coverHeading:'Our tailored engagement',coverSubtitle:'Custom scope'},professionalFees:[{id:'p1',amount:'1234',description:'Custom work'}],scope:[],sections:[{id:'custom',body:'Keep this term'}]});
  const before=structuredClone(x.state);x.render();
  assert.deepEqual(x.state,{...before,coverDesign84:'calm-editorial'});
  const snapshot=JSON.stringify(x.state);x.render();assert.equal(JSON.stringify(x.state),snapshot);
});

test('legacy issued and closed copies remain unchanged when viewed or printed',()=>{
  for(const status of ['Sent','Viewed','Partially signed','Accepted','Declined','Superseded','Cancelled','Archived']){
    const x=setup({status});const before=JSON.stringify(x.state);
    assert.match(x.render(),/legacy-cover/);assert.equal(JSON.stringify(x.state),before);
  }
  for(const evidence of [{sentAt:'2026-11-01'},{acceptedAt:'2026-11-01'}]){
    const x=setup(evidence),before=JSON.stringify(x.state);
    assert.match(x.render(),/legacy-cover/);assert.equal(JSON.stringify(x.state),before);
  }
});

test('already issued copies explicitly saved with the updated design continue to use it',()=>{
  for(const status of ['Sent','Viewed','Partially signed','Accepted','Archived']){
    const x=setup({status,coverDesign84:'calm-editorial',sentAt:'2026-12-17'}),before=JSON.stringify(x.state);
    assert.match(x.render(),/cover84-heading/);assert.equal(JSON.stringify(x.state),before);
  }
});

test('standalone send and acceptance transitions keep the cover chosen before the status change',()=>{
  const x=setup(),before=x.render();x.state.status='Sent';x.state.sentAt='2026-12-18';assert.equal(x.render(),before);
  x.state.status='Accepted';x.state.acceptedAt='2026-12-18';assert.equal(x.render(),before);
});
