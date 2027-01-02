'use strict';
// Node.js 22 Lambda. Restrict the Alexa Skills Kit trigger to this skill ID.
const say=(text,open=false)=>({version:'1.0',response:{
  outputSpeech:{type:'PlainText',text},shouldEndSession:!open
}});
exports.handler=async event=>{
  const {SKILL_ID,USER_ID,VOICE_TOKEN,SUPABASE_URL,PUBLISHABLE_KEY}=process.env;
  const system=event.context?.System, req=event.request;
  if(!SKILL_ID || !USER_ID || system?.application?.applicationId!==SKILL_ID ||
     system.user?.userId!==USER_ID) return say('このアカウントは連携されていません。');
  if(req.type==='SessionEndedRequest') return {version:'1.0',response:{}};
  const intent=req.intent, op=intent?.name;
  if(['AMAZON.StopIntent','AMAZON.CancelIntent'].includes(op)) return say('終了します。');
  if(req.type!=='IntentRequest'||!['Out','Buy','Count'].includes(op))
    return say('牛乳なくなった、食パン買っといて、卵あと三個、のように言ってください。',true);
  const food=intent.slots?.food?.value?.normalize('NFKC').trim();
  if(!food||food.length>50||/[<>\x00-\x1f]/.test(food)||/^(いつもの|あれ|それ|これ)/.test(food))
    return say('食材名を入れて、もう一度お願いします。',true);
  const amount=op==='Count'?Number(intent.slots?.amount?.value):null;
  if(op==='Count'&&(!Number.isInteger(amount)||amount<1||amount>999))
    return say('卵あと三個、のように言ってください。ゼロなら、なくなったと言ってください。',true);
  try{
    if(!VOICE_TOKEN||!PUBLISHABLE_KEY||!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_URL)) throw Error();
    const r=await fetch(SUPABASE_URL+'/rest/v1/rpc/voice_pantry',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(4500),
      headers:{apikey:PUBLISHABLE_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({token:VOICE_TOKEN,rid:req.requestId,op,food,amount})
    });
    if(!r.ok) throw Error();
    const result=await r.json();
    if(typeof result!=='string') throw Error();
    return say(result);
  }catch{return say('更新結果を確認できませんでした。アプリで確認してください。');}
};
