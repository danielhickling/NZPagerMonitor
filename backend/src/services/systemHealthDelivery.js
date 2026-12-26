'use strict';
const crypto=require('node:crypto');
const {clean}=require('./systemHealthModel');
const validOwner=(user,owner)=>!!user&&user.is_platform_admin===1&&user.id===owner?.userId&&user.org_id===owner?.orgId&&['admin','editor'].includes(user.role);
function url(value,discord=false){
  try{
    const u=new URL(value);
    if(u.username||u.password||u.hash||(!discord&&!['http:','https:'].includes(u.protocol)))return null;
    if(discord&&(u.protocol!=='https:'||!['discord.com','discordapp.com','canary.discord.com','ptb.discord.com'].includes(u.hostname)||
      !/^\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9._-]+\/?$/.test(u.pathname)))return null;
    return u.href;
  }catch(_){return null;}
}
const fingerprint=(target,secret='')=>target?crypto.createHash('sha256').update(JSON.stringify([target,secret||''])).digest('hex'):null;
function payloadFor(batch){
  const events=batch.events.map(e=>({category:e.category,type:e.type,label:clean(e.label),detail:clean(e.detail,300),timestamp:new Date(e.at).toISOString()}));
  const test=events.every(e=>e.type==='test');
  const title=test?'NZ Pager Monitor — health test':events.some(e=>e.type==='alert')?'NZ Pager Monitor — system health alert':'NZ Pager Monitor — system health recovery';
  const full=events.map(e=>`${e.type==='restored'?'RESTORED':e.type==='test'?'TEST':'ALERT'}: ${e.label} — ${e.detail}`).join('\n')+
    (batch.omitted?'\n'+batch.omitted+' additional event(s); see System Health history.':'');
  return {type:'system_health',title,body:full.slice(0,3500),timestamp:events[0]?.timestamp,events,omitted:batch.omitted||0};
}
async function deadline(fn,ms=18000){
  let timer;
  try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),ms);timer.unref?.();})]);}
  finally{clearTimeout(timer);}
}
function createDelivery({getUser,getEmail,getDiscord,getHooks,sendEmail,sendWebPush,sendNativePush,fetcher=fetch,timeout=deadline}){
  async function send(batch){
    const cfg=batch.config,c=cfg.channels,o=cfg.owner;
    const user=o&&getUser(o.userId);
    if(!validOwner(user,o))return 'Blocked: destination owner no longer authorised';
    const payload=payloadFor(batch),tasks=[];
    const add=(name,fn)=>tasks.push(Promise.resolve().then(()=>timeout(fn)).then(r=>name+' '+r,()=>name+' failed'));
    if(c.email)add('Email',async()=>{
      const smtp=getEmail();
      if(!smtp.enabled||!smtp.host||!smtp.user||!user.email)return 'unavailable';
      await sendEmail(smtp,{to:user.email,subject:payload.title,text:payload.body});
      return 'accepted';
    });
    if(c.discord)add('Discord',async()=>{
      const discord=getDiscord(o.orgId);
      const target=discord?.enabled&&url(discord.url,true);
      if(!target)return 'unavailable';
      if(fingerprint(target)!==cfg.bindings?.discord)return 'changed; reapprove';
      const response=await fetcher(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'NZ Pager Monitor',allowed_mentions:{parse:[]},
          embeds:[{title:payload.title,description:payload.body.slice(0,3900),color:payload.events.some(e=>e.type==='alert')?0xc63838:0x27845f}]})});
      if(!response.ok)throw new Error('delivery failed');
      return 'accepted';
    });
    if(c.webhookId)add('Webhook',async()=>{
      const hook=getHooks(o.orgId).find(h=>h.id===c.webhookId&&h.enabled);
      const target=hook&&url(hook.url);
      if(!target)return 'unavailable';
      if(fingerprint(target,hook.secret)!==cfg.bindings?.webhook)return 'changed; reapprove';
      const body=JSON.stringify(payload),headers={'Content-Type':'application/json','User-Agent':'NZPagerMonitor/health'};
      if(hook.secret)headers['X-PagerMonitor-Signature']='sha256='+crypto.createHmac('sha256',hook.secret).update(body).digest('hex');
      const response=await fetcher(target,{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw new Error('delivery failed');
      return 'accepted';
    });
    if(c.push)add('Push',async()=>{
      const push={title:payload.title,body:payload.body.slice(0,600),tag:'pm-system-health',
        data:{kind:'system_health',timestamp:payload.timestamp||''}};
      const results=await Promise.allSettled([sendWebPush(o.userId,push),sendNativePush(o.userId,push)]);
      const valid=results.filter(r=>r.status==='fulfilled').map(r=>r.value);
      const total=valid.reduce((n,r)=>n+(r.total||0),0),accepted=valid.reduce((n,r)=>n+(r.accepted||0),0);
      return total?`${accepted}/${total} accepted`:'unavailable';
    });
    const results=await Promise.all(tasks);
    return results.length?results.join('; '):'No destinations configured';
  }
  return {send};
}
// The configured SMTP transport is reused as a destination, but use a
// separately bounded, certificate-verifying connection for system alerts.
async function smtpSend(cfg,{to,subject,text}){
  // An existing user account email is the only selectable recipient.
  if(typeof to!=='string'||to.length>254||!/^[^\s@<>(),;\"\\]+@[^\s@<>(),;\"\\]+\.[^\s@<>(),;\"\\]+$/.test(to))throw new Error('Invalid account email');
  const transport=require('nodemailer').createTransport({host:cfg.host,port:Number(cfg.port)||587,
    secure:!!cfg.secure,requireTLS:!cfg.secure,auth:{user:cfg.user,pass:cfg.password},
    connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,tls:{rejectUnauthorized:true}});
  try{const result=await transport.sendMail({from:cfg.from||cfg.user,to,subject,text});if(!result.accepted?.length)throw new Error('SMTP rejected');}
  finally{transport.close();}
}
const delivery=createDelivery({
  getUser:id=>require('./database').getUserById(id),
  getEmail:()=>require('./email').getEmailConfig(),
  getDiscord:id=>require('./notifications').getConfig(id).discord,
  getHooks:id=>require('./database').getWebhooks(id),
  sendEmail:smtpSend,
  sendWebPush:(id,p)=>require('./webpush').sendHealthPush(id,p),
  sendNativePush:(id,p)=>require('./fcmPush').sendHealthPush(id,p),
});
function optionsFor(session){
  const db=require('./database'),owner={userId:session.userId,orgId:session.orgId};
  const u=db.getUserById(owner.userId);
  if(!validOwner(u,owner))throw new Error('Active platform administrator account required');
  const smtp=require('./email').getEmailConfig(),discord=require('./notifications').getConfig(owner.orgId).discord;
  return {owner,username:clean(u.username,100),emailReady:!!(u.email&&smtp.enabled&&smtp.host&&smtp.user),
    discordReady:!!(discord?.enabled&&url(discord.url,true)),
    pushDevices:Math.min(8,db.getDb().prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id=?').get(owner.userId).n)+
      Math.min(8,db.getDb().prepare('SELECT COUNT(*) AS n FROM fcm_tokens WHERE user_id=?').get(owner.userId).n),
    webhooks:db.getWebhooks(owner.orgId).filter(h=>h.enabled&&url(h.url)).slice(0,100).map(h=>({id:h.id,name:clean(h.name,100)}))};
}
function destinationBindings(owner,channels){
  const discord=channels?.discord&&require('./notifications').getConfig(owner.orgId).discord;
  const hook=channels?.webhookId&&require('./database').getWebhooks(owner.orgId).find(h=>h.id===channels.webhookId&&h.enabled);
  return {discord:discord?.enabled?fingerprint(url(discord.url,true)):null,
    webhook:hook?fingerprint(url(hook.url),hook.secret):null};
}
module.exports={createDelivery,payloadFor,validOwner,url,fingerprint,optionsFor,destinationBindings,send:delivery.send};
