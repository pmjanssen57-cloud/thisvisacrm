import {formReplyDatabase,runAutoReplies} from './_form-auto-replies.mjs';

export default async function(){
  const result=await runAutoReplies(formReplyDatabase());
  console.log('Automatic form receipts',result);
  return new Response(JSON.stringify(result),{headers:{'content-type':'application/json'}});
}
export const config={schedule:'* * * * *'};
