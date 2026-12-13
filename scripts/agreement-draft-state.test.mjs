import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import draftState from '../public/agreement-draft-state.js';
const base=()=>({status:'Draft',appType:'other',sections:[{id:'introduction',body:'Baseline'}],scope:[{id:'s',text:'Other agreed work',enabled:true}],professionalFees:[{id:'p',amount:'',scopeIds:['s']}],governmentFees:[],signatories:[],client:{clientName:'Synthetic Client',adviserName:'Synthetic Adviser'},template:{coverSubtitle:'Other Immigration Matter'},compliance:{licenceType:'Full'}});

test('status-only new draft shell restores real authoring arrays',()=>{
 const input={status:'Draft'},next=draftState.restore(input,base(),{status:'Draft'});
 assert.equal(next.appType,'other');assert.equal(next.scope.length,1);assert.equal(next.professionalFees.length,1);
 assert.equal(next.client.clientName,'Synthetic Client');assert.equal(next.feeConfirmed,false);assert.equal(next.clientChecked,false);assert(next.draftRecoveryV1829.fields.includes('scope'));assert.deepEqual(input,{status:'Draft'});
});
test('existing client edits, fees, custom sections and unknown fields survive partial recovery',()=>{
 const input={...base(),client:{clientName:'Tailored client',custom:'Retain'},template:{adminFee:'Custom charge'},sections:[{id:'custom',body:'Keep this clause'}],scope:[{id:'custom-scope',text:'Specific agreed work'}],professionalFees:[{id:'custom-fee',amount:'1234',scopeIds:['custom-scope']}],unknown:{keep:true}};delete input.compliance;
 const next=draftState.restore(input,base(),{status:'Draft'});
 for(const key of ['sections','scope','professionalFees','unknown'])assert.deepEqual(next[key],input[key]);
 assert.equal(next.template.adminFee,'Custom charge');assert.equal(next.client.custom,'Retain');
});
test('deliberately empty service, fee and signatory arrays remain empty',()=>{
 const input={status:'Draft',scope:[],professionalFees:[],governmentFees:[],signatories:[],sections:[]};
 const next=draftState.restore(input,base(),{status:'Draft'});
 for(const key of ['scope','professionalFees','governmentFees','signatories','sections'])assert.deepEqual(next[key],[]);
});
test('complete drafts round-trip without adding recovery fields or resetting confirmations',()=>{
 const original={...base(),feeConfirmed:true,clientChecked:true};assert.deepEqual(draftState.restore(original,base()),original);
});
test('issued, previously issued and manually completed partial records cannot be reconstructed',()=>{
 for(const record of [{status:'Sent'},{status:'Accepted'},{status:'Draft',issuedAt:'2026-12-01'},{status:'Draft',manualStatus:{recordedAt:'earlier'}}])assert.throws(()=>draftState.restore({status:'Draft'},base(),record),/historical/);
 assert.throws(()=>draftState.restore({sentAt:'2026-12-01'},base(),{status:'Draft'}),/historical/);
});
test('malformed fields are retained for adviser review while restoring renderable lists',()=>{
 const next=draftState.restore({scope:null,signatories:{}},base(),{status:'Draft',manualStatus:{}});
 assert(Array.isArray(next.scope));assert(Array.isArray(next.signatories));assert.equal(next.draftRecoveryV1829.originalFields.scope,null);
});
test('JSON and recognised legacy state wrappers are read without mutating the source',()=>{
 const state=base();assert.deepEqual(draftState.read(JSON.stringify(state)),state);assert.deepEqual(draftState.read({state}),state);assert.throws(()=>draftState.read('not JSON'));
});
test('new database records stay empty and full drafts still get adviser content upgrades',()=>{
 let called=0;const upgrade=(s)=>{called++;return {...s,adviserPresentationVersion:'test'}};
 assert.deepEqual(draftState.forStorage({},'Draft',[],upgrade),{});assert.equal(called,0);
 assert.equal(draftState.forStorage(base(),'Draft',[],upgrade).adviserPresentationVersion,'test');assert.equal(called,1);
});
function loader(){
 const source=fs.readFileSync(new URL('../public/agreement-studio.js',import.meta.url),'utf8');
 const start=source.indexOf('  function createState(payload=');const end=source.indexOf('\n  function ',start+10);
 const c=vm.createContext({window:{THIS_AGREEMENT_DRAFT_STATE:draftState,THIS_AGREEMENT_ADVISER_CONTENT:{upgradeDraft:s=>s}},crmAdvisers:[],APP_TYPES:{smc:{title:'SMC'},other:{title:'Other Immigration Matter'},visitor:{title:'Visitor Visa'}},clone:x=>structuredClone(x),defaultState:()=>({...base(),appType:'smc',client:{clientName:'Sample name'}}),appTypeFromCaseType:()=> 'other',applyServiceSuggestions:(s,type)=>{s.scope=[{id:'scope-'+type,text:type+' work',enabled:true}];s.professionalFees=[{id:'fee-'+type,amount:'',scopeIds:['scope-'+type]}];s.governmentFees=[];return s;},mapClient:()=>({clientName:'Synthetic Client'}),seedAdviserDetails:s=>s,hydrateLinkedClient:s=>s,applyMasterTemplate:s=>s,normaliseMandatoryAgreementContent:s=>s,normaliseTemplateSettings:s=>s,normaliseComplianceState:s=>s,mergeAcceptanceDetails:s=>s,isLockedIssuedStatus:s=>['Sent','Viewed','Accepted'].includes(s),DEFAULT_CONFLICT_DISCLOSURE:'None',DEFAULT_DISBURSEMENTS:'None'});
 vm.runInContext(source.slice(start,end),c);return c;
}
test('actual Studio loader recovers a status-only shell using the selected category and client',()=>{
 const next=loader().createState({agreementSet:{appType:'visitor',status:'Draft',studioState:{status:'Draft'},standaloneLabel:'Synthetic Client',recipientEmail:'test@example.test'}});
 assert.equal(next.appType,'visitor');assert.equal(next.scope[0].text,'visitor work');assert.equal(next.client.clientName,'Synthetic Client');assert.equal(next.template.coverSubtitle,'Visitor Visa');assert.equal(next.professionalFees[0].id,'fee-visitor');
});
test('actual Studio loader preserves an intentionally cleared scope and rejects an empty issued record',()=>{
 const next=loader().createState({agreementSet:{appType:'other',status:'Draft',studioState:{status:'Draft',scope:[],professionalFees:[]}}});assert.equal(next.scope.length,0);assert.equal(next.professionalFees.length,0);
 assert.throws(()=>loader().createState({agreementSet:{appType:'other',status:'Sent',studioState:{}}}),/historical/);
});
test('actual backend save stores an empty draft shell as an empty object',async()=>{
 const source=fs.readFileSync(new URL('../netlify/functions/crm.mjs',import.meta.url),'utf8');const start=source.indexOf('async function saveAgreementSet('),end=source.indexOf('\nasync function ',start+10);let stored;
 const database={sql:async(strings,...values)=>{const query=strings.join('');if(query.includes('FROM advisers'))return[];if(query.includes('INSERT INTO agreement_sets')){stored=JSON.parse(values[8]);return [{id:'synthetic',studio_state:stored}];}throw new Error('Unexpected query');}};
 const c=vm.createContext({db:()=>database,isUuid:()=>false,normaliseJsonObject:v=>v||{},agreementDraftState:draftState,agreementAdviserContent:{upgradeDraft:s=>s},mapAgreementSetFromDb:s=>s});vm.runInContext(source.slice(start,end),c);
 await c.saveAgreementSet({appType:'other',status:'Draft',studioState:{}});assert.deepEqual(stored,{});
});

test('partial client content and deliberately emptied lists do not trigger published-master replacement',()=>{
 assert.equal(draftState.hasAuthoringContent({status:'Draft'}),false);
 for(const saved of [{scope:[]},{professionalFees:[]},{client:{clientName:'Retain this edit'}},{template:{adminFee:'Custom'}}])assert.equal(draftState.hasAuthoringContent(saved),true);
 const adapter=fs.readFileSync(new URL('../public/agreement-library.js',import.meta.url),'utf8');assert(adapter.includes('isNew:payload=>!window.THIS_AGREEMENT_DRAFT_STATE.hasAuthoringContent'));
});
