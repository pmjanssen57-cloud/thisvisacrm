import {PGlite} from '@electric-sql/pglite';
import {build} from 'esbuild';
import crypto from 'node:crypto';

export async function createIntakeFixture() {
  const pg=new PGlite(),files=new Map(),mail=[];
  await pg.exec("CREATE TABLE advisers(id UUID PRIMARY KEY,name TEXT,email TEXT,active BOOLEAN); INSERT INTO advisers VALUES('00000000-0000-4000-8000-000000000011','Alex Adviser','private-alex@example.test',TRUE),('00000000-0000-4000-8000-000000000012','Morgan Adviser','private-morgan@example.test',TRUE),('00000000-0000-4000-8000-000000000013','Former Adviser','private-former@example.test',FALSE)");
  const options={failMail:false};
  const db={sql:async(strings,...params)=>{
    const sql=strings.reduce((out,part,i)=>out+part+(i<params.length?'$'+(i+1):''),'');
    if(sql.includes('CREATE EXTENSION IF NOT EXISTS pgcrypto'))return [];
    return (await pg.query(sql,params)).rows;
  }};
  globalThis.__intakeTestDb=db;
  globalThis.__intakeTestStore={async set(key,value){files.set(key,value);},async get(key){return files.get(key);},async delete(key){files.delete(key);}};
  const bundle=await build({entryPoints:[new URL('../netlify/functions/intake.mjs',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')],bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'synthetic-intake-services',setup(builder){
    builder.onResolve({filter:/^@netlify\/(database|blobs)$/},args=>({path:args.path,namespace:'synthetic'}));
    builder.onResolve({filter:/_notification-recipients\.mjs$/},()=>({path:'recipients',namespace:'synthetic'}));
    builder.onLoad({filter:/.*/,namespace:'synthetic'},args=>({contents:args.path==='@netlify/database'?'export const getDatabase=()=>globalThis.__intakeTestDb;':args.path==='@netlify/blobs'?'export const getStore=()=>globalThis.__intakeTestStore;':"export const getNotificationRecipients=async()=>['staff@example.test'];",loader:'js'}));
  }}]});
  const handlerModule=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const oldFetch=globalThis.fetch;
  const oldEnv=Object.fromEntries(['MICROSOFT_TENANT_ID','MICROSOFT_CLIENT_ID','MICROSOFT_CLIENT_SECRET'].map(key=>[key,process.env[key]]));
  for(const key of Object.keys(oldEnv))process.env[key]='synthetic-test-only';
  globalThis.fetch=async(url,init)=>{
    if(String(url).startsWith('https://login.microsoftonline.com/'))return Response.json({access_token:'synthetic-only'});
    if(String(url).startsWith('https://graph.microsoft.com/')){
      if(options.failMail)return Response.json({error:{message:'Synthetic delivery failure'}},{status:503});
      mail.push(JSON.parse(init.body));return new Response(null,{status:202});
    }
    throw new Error('External network is disabled in intake tests');
  };
  const call=async(query='',body={},headers={})=>{
    const request=new Request('http://localhost/.netlify/functions/intake'+query,{method:'POST',headers:{'content-type':'application/json',...headers},body:body instanceof Uint8Array?body:JSON.stringify(body)});
    const response=await handlerModule.default(request);
    return {status:response.status,...await response.json()};
  };
  await call('',{});
  const getAdvisers=async()=>{const response=await handlerModule.default(new Request('http://localhost/.netlify/functions/intake?advisers=1'));return {status:response.status,...await response.json()};};
  return {pg,db,mail,files,options,call,getAdvisers,retry:handlerModule.retryJourneyNotifications,
    token:()=>crypto.randomBytes(32).toString('base64url'),
    basic:{firstName:'Ava',lastName:'Example',email:'ava@example.test',currentLocation:'New Zealand',citizenship:'United Kingdom',targetPathway:'Work in New Zealand',isInNewZealand:'Yes',currentVisaType:'Work visa',currentVisaExpiry:'2027-06-30',helpNeeded:'I would like to understand my residence options.',consentToContact:true,privacyAcknowledged:true},
    async close(){globalThis.fetch=oldFetch;for(const [key,value]of Object.entries(oldEnv)){if(value===undefined)delete process.env[key];else process.env[key]=value;}await pg.close();},
    async reset(){await pg.exec('TRUNCATE intake_enquiries,intake_drafts,intake_journey_notifications CASCADE');if((await pg.query("SELECT to_regclass('email_notifications') AS table_name")).rows[0].table_name)await pg.exec('TRUNCATE email_notifications');mail.length=0;files.clear();options.failMail=false;}
  };
}
