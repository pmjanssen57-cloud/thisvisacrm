import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../public/agreement-studio.js',import.meta.url),'utf8');
const removal=source.slice(source.indexOf('function removeProfessionalService('),source.indexOf('function renderServiceLinks('));
function setup(){
 const state={status:'Draft',feeConfirmed:true,clientChecked:true,client:{name:'Keep'},scope:[{id:'a',enabled:true,text:'Work A'},{id:'b',enabled:true,text:'Work B'}],professionalFees:[{id:'p1',description:'Payment 1',amount:'100',scopeIds:['a']},{id:'p2',description:'Payment 2',amount:'200',scopeIds:['b']}],governmentFees:[{id:'g1',amount:'99'},{id:'g2',amount:'88'}]};
 const status={textContent:''},listeners=[],messages=[];let actions=[];
 const c=vm.createContext({state,console:{error(){}},document:{addEventListener:(...args)=>listeners.push(args)},editableServices:()=>!['Sent','Viewed','Partially signed','Accepted'].includes(state.status),esc:x=>String(x||''),serviceDialog:(title,body,value)=>{actions=value},dirty:()=>{status.textContent='Draft not saved'},renderAll:()=>{},toast:x=>messages.push(x),$:()=>status});
 vm.runInContext(removal,c);
 const click=(kind,id,index=0)=>{const row={dataset:{removalId:id,[kind+'Row']:String(index)}};const button={hasAttribute:name=>name===`data-${kind}-remove`,closest:()=>row};listeners[0][1]({target:{closest:()=>button},preventDefault(){}})};
 return {c,state,status,listeners,messages,click,choose:label=>actions.find(x=>x.label===label).run?.()};
}
test('confirmation removes the selected payment even after rows are reordered',()=>{
 const x=setup();x.c.removeProfessionalService(0);x.state.professionalFees.reverse();x.choose('Remove service and payment');
 assert.deepEqual(x.state.professionalFees.map(p=>p.id),['p2']);assert.deepEqual(x.state.scope.map(s=>s.id),['b']);
 assert.equal(x.state.professionalFees[0].amount,'200');assert.equal(x.state.client.name,'Keep');assert.equal(x.state.feeConfirmed,false);assert.equal(x.state.clientChecked,false);
});
test('shared services stay when one linked payment is removed',()=>{
 const x=setup();x.state.professionalFees[1].scopeIds.push('a');x.c.removeProfessionalService(0);x.choose('Remove service and payment');assert.deepEqual(x.state.scope.map(s=>s.id),['a','b']);
});
test('payment-only removal retains scope and remaining amounts',()=>{
 const x=setup();x.c.removeProfessionalService(0);x.choose('Remove payment only');assert.equal(x.state.scope.length,2);assert.equal(x.state.professionalFees[0].amount,'200');assert.match(x.status.textContent,/Payment removed/);
});
test('legacy unlinked payment removes without needing a service dialog',()=>{
 const x=setup();delete x.state.professionalFees[0].scopeIds;x.c.removeProfessionalService(0);assert.equal(x.state.professionalFees.length,1);
});
test('persistent handler binds once and resolves current IDs after row replacement',()=>{
 const x=setup();x.c.bindAgreementRemoval();x.c.bindAgreementRemoval();assert.equal(x.listeners.length,1);
 x.state.professionalFees.reverse();x.click('prof','p1',0);x.choose('Remove service and payment');assert.deepEqual(x.state.professionalFees.map(p=>p.id),['p2']);
});
test('government and scope removal work through the same persistent handler',()=>{
 const x=setup();x.c.bindAgreementRemoval();x.click('gov','g2',0);assert.deepEqual(x.state.governmentFees.map(g=>g.id),['g1']);assert.equal(x.state.feeConfirmed,false);
 x.click('scope','b',0);assert.deepEqual(x.state.scope.map(s=>s.id),['a']);assert.equal(x.state.clientChecked,false);
});
test('issued records remain protected, including a status change while confirmation is open',()=>{
 for(const status of ['Sent','Viewed','Partially signed','Accepted']){const x=setup();x.c.bindAgreementRemoval();x.state.status=status;const before=JSON.stringify(x.state);x.click('prof','p1');x.click('gov','g1');x.click('scope','a');assert.equal(JSON.stringify(x.state),before);}
 const x=setup();x.c.removeProfessionalService(0);x.state.status='Sent';x.choose('Remove service and payment');assert.equal(x.state.professionalFees.length,2);
});
test('missing selected record gives visible feedback without removing another row',()=>{
 const x=setup();x.c.bindAgreementRemoval();x.click('gov','missing',0);assert.equal(x.state.governmentFees.length,2);assert.match(x.status.textContent,/Could not remove/);
});
