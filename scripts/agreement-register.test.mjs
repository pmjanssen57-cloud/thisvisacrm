import test from 'node:test';
import assert from 'node:assert/strict';
import {agreementPhase,agreementRows,filterAgreementRows,agreementViewCounts,signingProgress,canDeleteAgreementDraft,agreementAgeLabel,normaliseAgreementView,mergeAgreementSnapshot} from '../src/agreement-register.mjs';
const records=[
 {id:'draft',status:'Draft',clientId:'c1',title:'Custom strategy scope',appType:'smc',updatedAt:'2026-12-14T20:00:00Z',createdAt:'2026-12-01T00:00:00Z'},
 {id:'ready',status:'Ready',standaloneLabel:'Avery Reed',adviserId:'a2',createdAt:'2026-11-01T00:00:00Z',updatedAt:'2026-12-10T00:00:00Z'},
 {id:'sent',status:'Sent',intakeId:'i1',issuedAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-13T00:00:00Z'},
 {id:'viewed',status:'Viewed',standaloneLabel:'Robin Vale',issuedAt:'2026-12-10T00:00:00Z'},
 {id:'partial',status:'Partially signed',standaloneLabel:'Morgan King',issuedAt:'2026-12-03T00:00:00Z'},
 {id:'accepted',status:'Accepted',acceptedAt:'2026-12-12T00:00:00Z',updatedAt:'2026-12-15T00:00:00Z'},
 {id:'manual',status:'Completed externally',manualStatus:{signedDate:'2026-12-11',note:'Paper copy on file'}},
 {id:'cancelled',status:'Cancelled'}, {id:'superseded',status:'Superseded'}, {id:'declined',status:'Declined'}, {id:'archived',status:'Archived'},
];
const context={clients:[{id:'c1',firstName:'Jamie',lastName:'Park',email:'jamie@example.test',primaryAdviserId:'a1',matterRef:'MAT-204'}],intakes:[{id:'i1',firstName:'Taylor',lastName:'Lane',email:'taylor@example.test',assignedAdviserId:'a1'}],advisers:[{id:'a1',name:'Adviser One'},{id:'a2',name:'Adviser Two'}],typeLabel:type=>type==='smc'?'Skilled Migrant Category':'Other Immigration Matter'};
const rows=()=>agreementRows(records,context);
test('draft, waiting, completed and closed views classify every current status without changing records',()=>{
 const before=JSON.stringify(records);assert.deepEqual(agreementViewCounts(rows()),{drafts:2,waiting:3,completed:2,closed:4,all:11});assert.equal(JSON.stringify(records),before);
 for(const view of ['drafts','waiting','completed','closed'])assert(filterAgreementRows(rows(),{view}).every(r=>agreementPhase(r.record)===view));
});
test('search finds client, intake, standalone, email, custom title, matter reference and adviser',()=>{
 for(const [query,id] of [['jamie park','draft'],['MAT-204','draft'],['custom strategy','draft'],['taylor@example.test','sent'],['Taylor Lane','sent'],['Avery Reed','ready'],['adviser two','ready']])assert(filterAgreementRows(rows(),{view:'all',query}).some(r=>r.id===id),query);
});
test('adviser, source and status filters compose and do not leak other records',()=>{
 assert.deepEqual(filterAgreementRows(rows(),{view:'all',adviser:'a1',source:'intake',status:'Sent'}).map(r=>r.id),['sent']);
 assert.equal(filterAgreementRows(rows(),{view:'drafts',adviser:'a2',query:'Avery'}).length,1);
});
test('a converted intake linked to a client appears once under client source',()=>{
 const result=agreementRows([{id:'one',clientId:'c1',intakeId:'i1'}],context);assert.equal(result.length,1);assert.equal(result[0].source,'client');assert.equal(result[0].subject,'Jamie Park');
});
test('oldest-sent sorting uses real issue dates and puts unknown dates last',()=>{
 const waiting=[...rows(),...agreementRows([{id:'unknown',status:'Sent',updatedAt:'2020-01-01'}])];assert.deepEqual(filterAgreementRows(waiting,{view:'waiting',sort:'waiting'}).map(r=>r.id),['sent','partial','viewed','unknown']);
});
test('activity sorting uses acceptance date for completed records and leaves unknown dates last',()=>{
 assert.deepEqual(filterAgreementRows(rows(),{view:'completed'}).map(r=>r.id),['accepted','manual']);
 assert.equal(filterAgreementRows(rows(),{view:'all'})[0].id,'draft');
});
test('year filters use New Zealand calendar years across the UTC boundary',()=>{
 const result=agreementRows([{id:'nz-year',status:'Accepted',acceptedAt:'2026-12-31T12:30:00Z'}]);assert.equal(filterAgreementRows(result,{view:'completed',year:'2027'}).length,1);assert.equal(filterAgreementRows(result,{view:'completed',year:'2026'}).length,0);
});
test('waiting ages use calendar days in New Zealand, without a fabricated issue date',()=>{
 assert.equal(agreementAgeLabel({status:'Sent',issuedAt:'2026-12-14T10:30:00Z'},Date.parse('2026-12-14T12:00:00Z')),'Sent 1 day ago');assert.equal(agreementAgeLabel({status:'Viewed'}),'');assert.equal(agreementAgeLabel({status:'Accepted',issuedAt:'2026-12-01'}),'');
});
test('signing counts use required people and do not invent counts from an overall status',()=>{
 assert.equal(signingProgress({status:'Partially signed'}),null);
 assert.deepEqual(signingProgress({signatories:[{status:'Accepted'},{status:'Sent'},{status:'Accepted',required:false}]}),{signed:1,total:2,text:'1 of 2 signed'});
 assert.equal(signingProgress({status:'Partially signed',manualStatus:{note:'Paper signature on file'},signatories:[{status:'Sent'}]}).text,'0 of 1 electronically signed');
});
test('delete is limited to never-issued drafts with no signature or manual history',()=>{
 assert.equal(canDeleteAgreementDraft({status:'Draft'}),true);assert.equal(canDeleteAgreementDraft({status:'Ready'}),true);
 for(const r of [{status:'Sent'},{status:'Accepted'},{status:'Cancelled'},{status:'Draft',issuedAt:'2026-01-01'},{status:'Draft',studioState:{sentAt:'2026-01-01'}},{status:'Draft',signatories:[{status:'Accepted'}]},{status:'Draft',manualStatus:{note:'Prior completion'}}])assert.equal(canDeleteAgreementDraft(r),false);
});
test('unrecognised statuses remain discoverable in All, without being called completed',()=>{
 const result=agreementRows([{id:'legacy',status:'Legacy status',title:'Older record'}]);assert.equal(filterAgreementRows(result,{view:'all'}).length,1);assert.equal(filterAgreementRows(result,{view:'completed'}).length,0);
});
test('old active view opens on drafts and named sorting is stable with missing dates',()=>{
 assert.equal(normaliseAgreementView('active'),'drafts');assert.equal(normaliseAgreementView('all'),'all');
 const result=agreementRows([{id:'b',standaloneLabel:'Same'},{id:'a',standaloneLabel:'Same'}]);assert.deepEqual(filterAgreementRows(result,{view:'all',sort:'name'}).map(r=>r.id),['a','b']);
});
test('multiple drafts for the same client retain distinguishing title details',()=>{
 const result=agreementRows([{id:'a',standaloneLabel:'Jamie Park',appType:'smc',title:'Jamie Park — first consultation'},{id:'b',standaloneLabel:'Jamie Park',appType:'smc',title:'Jamie Park — revised scope'},{id:'c',standaloneLabel:'Jamie Park',appType:'smc',title:'Jamie Park - Skilled Migrant Category (SMC)'}],context);
 assert.equal(result[0].titleDetail,'first consultation');assert.equal(result[1].titleDetail,'revised scope');assert.equal(result[2].titleDetail,'');
});
test('closing or saving Studio preserves the chosen register title and existing metadata',()=>{
 const current={id:'keep-id',title:'Jamie Park — revised scope awaiting documents',clientId:'c1',intakeId:'i1',signatories:[{id:'signer'}],studioState:{old:true}};
 const snapshot={title:'Jamie Park - Skilled Migrant Category (SMC)',appType:'smc',status:'Draft',studioState:{scope:[],professionalFees:[],client:{clientName:'Jamie Park'}}};
 const next=mergeAgreementSnapshot(current,snapshot);assert.equal(next.title,current.title);assert.deepEqual(next.studioState,snapshot.studioState);assert.equal(next.clientId,'c1');assert.equal(next.intakeId,'i1');assert.deepEqual(next.signatories,current.signatories);assert.deepEqual(current.studioState,{old:true});
});
