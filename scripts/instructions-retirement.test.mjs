import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const template=require('../public/instructions-temporary-retirement.js');
const read=name=>fs.readFileSync(new URL('../public/'+name,import.meta.url),'utf8');
const context=vm.createContext({window:{THIS_TEMPORARY_RETIREMENT:template}});
vm.runInContext(read('instructions-case-plan.js'),context);
const plans=context.window.THIS_CASE_PLAN81;
const text=JSON.stringify(template.pack);

test('retirement starts as independent Road Map and Documentation Guide copies',()=>{
  assert.equal(template.id,'temporary-retirement');
  assert.deepEqual(Object.keys(template.pack.docs),['roadmap','documents']);
  const a=structuredClone(template.pack),b=structuredClone(template.pack);
  a.docs.roadmap.blocks[0].html='Client-specific wording';
  assert.notEqual(a.docs.roadmap.blocks[0].html,b.docs.roadmap.blocks[0].html);
  for(const doc of Object.values(template.pack.docs)){
    assert.equal(new Set(doc.blocks.map(b=>b.id)).size,doc.blocks.length);
    assert(doc.blocks.every(b=>b.enabled&&b.html));
  }
});
test('financial thresholds, age and different funding purposes remain explicit',()=>{
  for(const fact of ['66 or over at application','NZ$750,000','NZ$500,000','NZ$60,000','two years','additional funds'])assert(text.includes(fact),fact);
  assert(text.includes('dependent children cannot'));
  assert(text.includes('does not itself grant residence'));
});
test('transfer deadline and current prohibited domestic payment route are explained',()=>{
  for(const fact of ['within three months of the date','cannot be extended','local or domestic payment','does not satisfy','independent professional','case-by-case secured-borrowing'])assert(text.includes(fact),fact);
  assert(text.includes('time invested before approval in principle does not count'));
});
test('insurance includes rating, benefits, annual limit, renewability and permitted exclusions',()=>{
  for(const fact of ['A (strong)','NZ$500,000 per annum','NZ$3,000','24 months','before visa grant','evacuation','pre-existing conditions','insurer credit-rating evidence'])assert(text.includes(fact),fact);
});
test('evidence requests never assign children to a retirement application',()=>{
  for(const b of template.pack.docs.documents.blocks){
    assert(b.requests.length>0,b.id);
    for(const r of b.requests){assert(r.title&&r.note);assert(r.roles.every(role=>['Main applicant','Partner'].includes(role)));}
  }
});
test('case-fact regeneration keeps retirement-specific timing and insurance and escapes adviser facts',()=>{
  const model={facts:{pathway:template.title,funds:'<script>alert(1)</script>',insurance:'Annual renewal agreed',deadline:'14 March 2027'},options:{}};
  const result=plans.generate(template.id,model,{},null,template.standard);
  assert.equal(result.intro,template.pack.docs.roadmap.intro);
  assert.equal(result.documentsIntro,template.pack.docs.documents.intro);
  assert(result.roadmap.strategy.includes('&lt;script&gt;'));
  assert(!result.roadmap.strategy.includes('<script>'));
  for(const id of ['timeline','insurance','investments','transfers'])assert.equal(result.roadmap[id],template.standard.sections.find(b=>b.id===id).html);
  assert(result.roadmap.strategy.includes('14 March 2027'));
  assert(result.roadmap.strategy.includes('66 or over at application'));
  assert(result.roadmap.strategy.includes('dependent children cannot'));
  assert(result.roadmap.strategy.includes('does not itself grant residence'));
  assert.equal(plans.fields(template.id).length,6);
});
test('existing categories keep their previous generator output',()=>{
  const previous=JSON.parse(fs.readFileSync(new URL('./fixtures/instructions-previous-plans.json',import.meta.url),'utf8'));
  for(const id of ['smc','investor','parent','visitor','student','res-approved-parent-ret']){
    const args=[id,{facts:{pathway:'Saved pathway',employer:'Existing company',purpose:'Holiday'},options:{}},{},null,{sections:[{id:'strategy',html:'<p>Existing wording</p>'}]}];
    assert.equal(JSON.stringify(plans.generate(...args)),JSON.stringify(previous[id]),id);
  }
});
test('CRM and template master selection expose the additive pack',()=>{
  const html=read('instructions-studio.html'),core=read('instructions-studio.js');
  assert(html.indexOf('/instructions-temporary-retirement.js?')<html.indexOf('/instructions-studio.js?'));
  assert(core.indexOf('PACK_DEFINITIONS[retirement.id]')<core.indexOf('let workspaceDrafts'));
  assert(core.includes('ROADMAP_MASTERS_V156[window.THIS_TEMPORARY_RETIREMENT.id]'));
  const app=fs.readFileSync(new URL('../App.jsx',import.meta.url),'utf8');
  assert(app.includes("{ value: 'temporary-retirement', label: 'Temporary Retirement Visitor Visa' }"));
});

test('new CRM copies recover evidence defaults after legacy template compaction',()=>{
  const pack=structuredClone(template.pack);
  // The legacy library compacts sections without their request metadata.
  for(const b of pack.docs.documents.blocks)delete b.requests;
  let sequence=0;
  const c=vm.createContext({structuredClone,window:{THIS_TEMPORARY_RETIREMENT:template,THIS_CASE_PLAN81:plans,THIS_INSTRUCTION_PLAN_WORDING:{introduction:'Generic opening',documents:'Generic documents'}},PACK_DEFINITIONS:{[template.id]:pack},PACK_LABELS:{[template.id]:template.title},createPackState:()=>({client:structuredClone(pack.client),docs:structuredClone(pack.docs)}),refreshUnchangedStandard80:()=>{},putMaster83:()=>{},thisNzIsoDate:()=> '2026-12-14',uid:()=>String(++sequence)});
  const builder=read('instructions-builder.js');
  vm.runInContext(builder.slice(builder.indexOf('  function freshStarter('),builder.indexOf('  function finishContext(')),c);
  const people={people:[{id:'main',role:'Main applicant',name:'Avery'},{id:'partner',role:'Partner',name:'Robin'}]};
  const result=c.freshStarter(template.id,{preparedFor:'Avery'},people);
  const req=result.instructionPeopleV51.requirements;
  assert.equal(Object.values(req).flat().length,15);
  assert.deepEqual(Array.from(req['documents:retirement-insurance'][0].personIds),['main','partner']);
  assert.deepEqual(Array.from(req['documents:retirement-ownership'][0].personIds),['main']);
  assert.equal(result.docs.roadmap.intro,template.pack.docs.roadmap.intro);
  assert.equal(result.docs.documents.intro,template.pack.docs.documents.intro);
  assert.equal(result.docs.documents.blocks.find(b=>b.id==='relationship').enabled,true);
});
