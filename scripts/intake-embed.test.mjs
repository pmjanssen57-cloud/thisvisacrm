import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const html=fs.readFileSync(new URL('../squarespace-two-stage-enquiry-v0.18.23.html',import.meta.url),'utf8');
const code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function setup(){
  const listeners={},attrs={},messages=[],scrolls=[];
  const frame={style:{},offsetHeight:1000,contentWindow:{postMessage:(...args)=>messages.push(args)},getAttribute:k=>attrs[k],setAttribute:(k,v)=>attrs[k]=v,addEventListener:(k,v)=>listeners['frame:'+k]=v,getBoundingClientRect:()=>({top:200})};
  const window={location:{search:'?resume=synthetic-resume-token'},matchMedia:()=>({matches:false}),pageYOffset:0,innerHeight:800,addEventListener:(k,v)=>listeners[k]=v,scrollTo:arg=>scrolls.push(arg)};
  vm.runInNewContext(code,{URL,URLSearchParams,Number,Math,document:{getElementById:()=>frame},window});
  const post=(data,origin='https://thisvisacrm.netlify.app',source=frame.contentWindow)=>listeners.message({data,origin,source});
  return {frame,messages,scrolls,post,listeners};
}
test('Squarespace passes the continuation token before loading the hosted form',()=>{const x=setup(),url=new URL(x.frame.src);assert.equal(url.origin,'https://thisvisacrm.netlify.app');assert.equal(url.pathname,'/intake');assert.equal(url.searchParams.get('resume'),'synthetic-resume-token');});
test('only messages from this exact frame and CRM origin can resize it',()=>{const x=setup(),data={source:'this-crm-intake',type:'THIS_INTAKE_EMBED_HEIGHT',height:1800};x.post(data,'https://unrelated.example');assert.equal(x.frame.style.height,undefined);x.post(data,undefined,{});assert.equal(x.frame.style.height,undefined);x.post(data);assert.equal(x.frame.style.height,'1808px');});
test('frame resizing rejects invalid heights and caps oversized messages',()=>{const x=setup();for(const height of [NaN,Infinity,-50,'nonsense'])x.post({source:'this-crm-intake',type:'THIS_INTAKE_EMBED_HEIGHT',height});assert.equal(x.frame.style.height,undefined);x.post({source:'this-crm-intake',type:'THIS_INTAKE_EMBED_HEIGHT',height:50000});assert.equal(x.frame.style.height,'20000px');});
test('parent requests height on load and resize using the exact target origin',()=>{const x=setup();x.listeners['frame:load']();x.listeners.resize();assert.equal(x.messages.length,2);assert(x.messages.every(args=>args[1]==='https://thisvisacrm.netlify.app'));});
