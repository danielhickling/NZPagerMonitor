'use strict';
// A service-user-only journal, independent of the checkout and browser session.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const R=require('./dependencyRuntime');
const terminal=['done','failed','rolled-back'];
const phases=['app-staging','app-restart','queued','staging','activating','rolling-back',...terminal];
const active=job=>!!job&&!terminal.includes(job.phase);
// Build 015–018 could mark a staged restart as failed if systemd terminated
// the helper in the same service cgroup. Recognise only the exact old marker,
// or the explicit new pending-restart flag, never arbitrary staging failures.
function restartFailed(job){
  if(job?.action!=='application'||job.phase!=='failed')return false;
  return job.restartPending===true||
    (job.logs?.at(-1)==='Update failed: Scoped service restart failed.'&&
      job.logs.includes('Application staged and backed up. Restarting service; dependency work will resume automatically.'));
}
function validate(job){
  if(!job||typeof job.id!=='string'||!/^[a-f0-9]{24}$/.test(job.id)||
     !phases.includes(job.phase)||!['application','dependencies','rollback'].includes(job.action)||
     !R.SHA.test(job.sha||'')||typeof job.withDependencies!=='boolean'||
     !Array.isArray(job.logs)||job.logs.length>150||!job.logs.every(l=>typeof l==='string'&&l.length<=500)||
     !Number.isFinite(job.createdAt)||!Number.isFinite(job.updatedAt))
    throw new Error('Invalid web update journal');
  if(job.restartPending!==undefined&&typeof job.restartPending!=='boolean')throw Error('Invalid restart state');
  if(job.before!==undefined) R.validateSelection(job.before);
  if(job.candidate!==undefined&&job.candidate!=='system'&&!R.STACK_ID.test(job.candidate))throw new Error('Invalid candidate');
  if(job.configured!==undefined&&(!Number.isInteger(job.configured)||job.configured<0))throw new Error('Invalid receiver count');
  if(['activating','rolling-back'].includes(job.phase)&&(!job.before||!job.candidate||job.configured===undefined))throw new Error('Missing activation journal');
  return job;
}
function createStore(base=R.root){
  const file=path.join(base,'web-job.json');
  function read(){
    try{
      const stat=fs.lstatSync(file);
      if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o077)||stat.size>512*1024)throw new Error('Invalid web update journal file');
      return validate(JSON.parse(fs.readFileSync(file,'utf8')));
    }catch(e){if(e.code==='ENOENT')return null;throw e;}
  }
  function write(job){
    validate(job);R.privateRoot(base);
    const temp=path.join(base,'.job-'+crypto.randomBytes(12).toString('hex'));
    try{
      const fd=fs.openSync(temp,'wx',0o600);
      try{fs.writeFileSync(fd,JSON.stringify(job)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      fs.renameSync(temp,file);
      const d=fs.openSync(base,'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
    }finally{fs.rmSync(temp,{force:true});}
    return job;
  }
  function create(action,sha,withDependencies){
    if(active(read()))throw new Error('An update is already running.');
    return write({id:crypto.randomBytes(12).toString('hex'),action,sha,withDependencies,
      phase:action==='application'?'app-staging':'queued',createdAt:Date.now(),updatedAt:Date.now(),logs:[]});
  }
  function change(id,patch={},lines=[]){
    const job=read();
    if(job?.id!==id||!active(job))throw new Error('Update job is no longer active');
    return write({...job,...patch,updatedAt:Date.now(),logs:[...job.logs,...lines.map(clean)].filter(Boolean).slice(-150)});
  }
  function reopenRestart(id,sha,line){
    const job=read();
    if(!restartFailed(job)||job.id!==id||job.sha!==sha)throw Error('No matching staged application restart to recover');
    // No source, receiver selection, backup or target SHA is mutated.
    return write({...job,phase:'app-restart',restartPending:true,updatedAt:Date.now(),
      logs:[...job.logs,clean(line)].slice(-150)});
  }
  return {read,write,create,change,reopenRestart};
}
function clean(line){
  return String(line).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x1f\x7f]/g,' ')
    .replace(/(https?:\/\/)[^\s/@]+@/gi,'$1[redacted]@').trim().slice(0,500);
}
module.exports={...createStore(),createStore,active,terminal,clean,restartFailed};
