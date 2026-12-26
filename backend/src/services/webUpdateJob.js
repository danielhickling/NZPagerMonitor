'use strict';
const path=require('node:path');
const {spawn}=require('node:child_process');
const R=require('./dependencyRuntime');
const S=require('./updateJobState');
const NZ=require('./nzUpdate');
const M=require('./dependencyHealth');
const PROJECT=path.resolve(__dirname,'../../..');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

function createCoordinator({store,readSelection,writeSelection,load,select,restart,health,verify,stage,appStage,appRestart,identity,checkout,lock,localEnabled,onError=()=>{}}){
  let shuttingDown=false;
  const noteShutdown=()=>{shuttingDown=true;};
  const busy=()=>S.active(store.read());
  const status=()=>store.read();
  const change=(j,patch,...lines)=>store.change(j.id,patch,lines);
  const finish=(j,phase,line)=>change(j,{phase},line);
  const failed=(j,e)=>finish(j,'failed','Update failed: '+e.message);
  async function restore(j,reason){
    change(j,{phase:'rolling-back'},reason,'Restoring previous receiver runtime.');
    // If this was emergency recovery from a legacy pending selection, retain
    // its previous good stack rather than booting the abandoned candidate.
    const before=j.before.pending?{active:j.before.previous,previous:j.before.active,pending:false}:j.before;
    try{
      writeSelection(before);
      select(before.active);
      await restart();
      if(!await verify(j.sha,before.active,j.configured))throw new Error('Previous receiver health could not be confirmed.');
      finish(j,'rolled-back','Previous runtime restored; receiver pipelines verified.');
    }catch(e){failed(j,new Error('Rollback attempted; '+e.message));}
  }
  async function activate(j,before,next,configured){
    load(next);
    // Record all recovery data durably before touching the selection.
    j=change(j,{phase:'activating',before,candidate:next,configured},'Candidate ready. Restarting local receiver pipelines and checking health.');
    try{
      const safeBefore=before.pending?before.previous:before.active;
      if(next!==safeBefore)writeSelection({active:next,previous:safeBefore,pending:true,webJob:j.id});
      else writeSelection({active:next,previous:before.active,pending:false});
      select(next);
      await restart();
      if(!await verify(j.sha,next,configured))throw new Error('New runtime did not pass receiver health verification.');
      writeSelection({active:next,previous:next===safeBefore?before.active:safeBefore,pending:false});
      finish(j,'done','Runtime active; all configured local receiver pipelines verified. Previous runtime retained.');
    }catch(e){await restore(j,'Activation failed: '+e.message);}
  }
  async function dependencies(j){
    if(!localEnabled()){
      if(j.action==='application')return finish(j,'done','Application updated. Local SDR is disabled; receiver dependency update skipped.');
      throw new Error('Local SDR is disabled; enable local reception before maintenance.');
    }
    if(!await checkout(j.sha))throw new Error('Running NZ checkout is not clean or has changed.');
    if(j.action==='rollback'){
      const release=await lock();
      try{
        const before=readSelection(), next=before.previous;
        if(!next)throw new Error('No previous runtime is available.');
        const h=health();
        if(!Number.isInteger(h?.sdr?.configured)||h.sdr.configured<1)throw new Error('No local receivers configured.');
        await activate(j,before,next,h.sdr.configured);
      }finally{release();}
      return;
    }
    change(j,{phase:'staging'},'Preparing receiver dependency candidates in the background. Current reception continues.');
    const result=await stage(j,line=>change(j,{},line));
    const release=await lock();
    try{
      if(!same(readSelection(),result.before)||!await checkout(j.sha)||
         !M.isHealthy(health(),j.sha,result.before.active,result.configured)||result.configured<1)
        throw new Error('Application, receiver health or dependency selection changed during staging. No activation.');
      if(!result.candidate)return finish(j,'done','Receiver dependencies already match the latest safe candidates. No restart needed.');
      await activate(j,result.before,result.candidate,result.configured);
    }finally{release();}
  }
  async function execute(j){
    try{
      if(j.phase==='app-staging'){
        await appStage(j,line=>change(j,{},line));
        j=change(j,{phase:'app-restart',restartPending:true},'Application staged and backed up. Restarting service; dependency work will resume automatically.');
      }
      if(j.phase==='app-restart'){
        await appRestart();
        // Only startup of the target commit can complete the job.
      }else await dependencies(j);
    }catch(e){
      // systemd stops all children in the service cgroup, including the
      // synchronous systemctl helper. A dying service must not overwrite the
      // durable restart marker. The new service verifies its own identity.
      if(j.phase==='app-restart'&&shuttingDown)return;
      try{failed(j,e);}catch(err){onError(err);}
    }
  }
  function start(action,sha,include){
    const j=store.create(action,sha,include);
    setImmediate(()=>execute(j));
    return j;
  }
  function retryRestart(sha){
    const previous=store.read();
    if(!S.restartFailed(previous)||previous.sha!==sha)throw Error('No matching staged application restart');
    const j=store.reopenRestart(previous.id,sha,'Retrying the staged application service restart. No application rebuild needed.');
    setImmediate(()=>execute(j));
    return j;
  }
  async function resume(){
    let j;
    try{
      j=store.read();
      // A real startup with the exact staged commit proves a recent legacy
      // failure was only a restart-reporting issue (or was manually resolved).
      // Never retry a stale failed job or a different target automatically.
      if(S.restartFailed(j)&&identity()===j.sha&&Date.now()-j.updatedAt<=24*60*60*1000&&await checkout(j.sha)){
        j=store.reopenRestart(j.id,j.sha,'Staged commit confirmed after earlier restart error; resuming the update.');
      }
      if(!S.active(j))return;
      if(j.phase==='app-restart'){
        if(identity()!==j.sha)return failed(j,new Error('Restarted service did not confirm the staged application commit.'));
        j=change(j,{phase:'queued',restartPending:false},'New application commit confirmed.');
        if(!j.withDependencies)return finish(j,'done','Application update complete.');
        await execute(j);
      }else if(j.phase==='queued'){
        if(j.action==='application'&&!j.withDependencies)return finish(j,'done','Application update complete.');
        await execute(j);
      }else if(['activating','rolling-back'].includes(j.phase)){
        const release=await lock();
        try{await restore(j,'Interrupted dependency activation detected after restart.');}finally{release();}
      }else failed(j,new Error('Update interrupted before activation. Refresh status and retry.'));
    }catch(e){
      if(j&&S.active(j)){try{failed(j,e);}catch(err){onError(err);}}
      else onError(e);
    }
  }
  return {busy,status,start,resume,noteShutdown,retryRestart};
}

function runWorker(script,args,j,log,parseResult=false){
  return new Promise((resolve,reject)=>{
    const p=spawn('/bin/bash',[path.join(PROJECT,script),...args],{cwd:PROJECT,env:{...NZ.gitEnvironment(),NZ_WEB_JOB_ID:j.id,NO_COLOR:'1',FORCE_COLOR:'0',TERM:'dumb'},stdio:['ignore','pipe','pipe']});
    let result=null,markers=0,outputError=null;
    const buffers={stdout:'',stderr:''};
    const line=(s,stream)=>{
      if(parseResult&&stream==='stdout'&&s.startsWith('NZPM_DEP_RESULT ')){
        markers++;
        try{result=JSON.parse(s.slice('NZPM_DEP_RESULT '.length));}catch(e){outputError=e;}
      }else if(S.clean(s)){
        try{log(s);}catch(e){outputError=e;p.kill('SIGTERM');}
      }
    };
    for(const stream of ['stdout','stderr']){
      p[stream].setEncoding('utf8');
      p[stream].on('data',chunk=>{
        buffers[stream]+=chunk;
        const lines=buffers[stream].split(/\r?\n/);buffers[stream]=lines.pop();
        for(const s of lines)line(s,stream);
        if(buffers[stream].length>16384){line(buffers[stream].slice(0,500),stream);buffers[stream]='';}
      });
    }
    p.on('error',reject);
    p.on('close',code=>{
      for(const stream of ['stdout','stderr'])if(buffers[stream])line(buffers[stream],stream);
      if(outputError||code!==0)return reject(new Error('Maintenance script failed; see update log.'));
      if(parseResult){
        try{
          if(markers!==1||!result||(result.candidate!==null&&!R.STACK_ID.test(result.candidate||''))||
             !Number.isInteger(result.configured)||result.configured<1||R.validateSelection(result.before).pending)
            throw new Error('Invalid staging result');
        }catch(e){return reject(new Error('Candidate stage did not return a valid verified result.'));}
      }
      resolve(result);
    });
  });
}
function acquireLock(){
  const file=path.join(path.dirname(R.privateRoot()),'update.lock');
  return new Promise((resolve,reject)=>{
    const p=spawn('/usr/bin/flock',['-n',file,'/bin/sh','-c','printf "locked\\n"; cat >/dev/null'],{stdio:['pipe','pipe','ignore']});
    let held=false,buf='';
    p.stdin.on('error',()=>{});
    p.stdout.on('data',b=>{buf+=b.toString();if(!held&&buf.includes('locked\n')){
      held=true;resolve(()=>p.stdin.end());
    }});
    p.on('error',reject);
    p.on('close',()=>{if(!held)reject(new Error('Another maintenance process holds the update lock.'));});
  });
}
function health(){
  try{
    const receivers=require('./sdr').getReceiverHealth(), r=R.runtimeStatus();
    return {ok:true,gitHash:NZ.installed.gitHash,dependencyStack:r.id,dependencyMode:r.mode,
      sdr:{configured:receivers.length,ready:receivers.filter(d=>d.running).length}};
  }catch(_){return null;}
}
function restartFailure(stderr,code,signal){
  // Do not expose sudo/systemctl command output or arbitrary environment data.
  if(/no new privileges|no_new_privs/i.test(stderr))return 'Scoped service restart failed: sudo is blocked by service privilege restrictions.';
  if(/password is required|a terminal is required|not allowed to execute|not in the sudoers/i.test(stderr))return 'Scoped service restart failed: sudo denied passwordless service restart.';
  if(/unit .*not found|unit .*not loaded/i.test(stderr))return 'Scoped service restart failed: pagermonitor service unit unavailable.';
  if(/access denied|authentication is required/i.test(stderr))return 'Scoped service restart failed: systemd denied service restart.';
  return 'Scoped service restart failed'+(signal?' (helper terminated)':Number.isInteger(code)?' (exit '+code+')':'')+'.';
}
function restartService(){
  return new Promise((resolve,reject)=>{
    const p=spawn('sudo',['-n','/usr/bin/systemctl','restart','pagermonitor'],{detached:true,stdio:['ignore','ignore','pipe'],
      env:{...process.env,LC_ALL:'C'}});
    let detail='',settled=false;
    // If the service is still alive after a successful systemctl invocation,
    // it did not complete the requested shutdown; don't leave an endless job.
    const deadline=setTimeout(()=>{p.kill('SIGTERM');finish('Service restart was not confirmed; retry the staged restart.');},45000);
    deadline.unref?.();
    function finish(message,delay=1800){
      if(settled)return;settled=true;clearTimeout(deadline);
      // Give a just-delivered shutdown signal time to reach the coordinator.
      // Normal systemd shutdown exits before this error can be recorded.
      setTimeout(()=>reject(new Error(message)),delay).unref?.();
    }
    p.stderr.on('data',chunk=>{if(detail.length<4096)detail+=(chunk.toString()).slice(0,4096-detail.length);});
    p.on('error',()=>finish('Scoped service restart failed: helper could not start.'));
    p.on('close',(code,signal)=>finish(code===0?'Service restart command returned but the running service did not exit.':restartFailure(detail,code,signal),code===0?10000:1800));
    p.unref();
  });
}
const coordinator=createCoordinator({
  store:S,readSelection:R.readSelection,writeSelection:value=>R.writeSelection(R.root,value),
  load:id=>R.loadStack(R.root,id),select:R.selectRuntime,
  restart:()=>require('./sdr').restartSdrPipeline(),
  health,verify:(sha,id,count)=>M.waitHealthy(health,sha,id,count),
  stage:(j,log)=>runWorker('tools/nz/update-dependencies.sh',['--web-stage'],j,log,true),
  appStage:(j,log)=>runWorker('update-web.sh',[j.sha],j,log),
  appRestart:restartService,identity:()=>NZ.installed.gitHash,
  checkout:async sha=>{const c=await NZ.inspectCheckout(PROJECT);return c.ready&&c.localCommits===sha&&NZ.installed.gitHash===sha;},
  lock:acquireLock,localEnabled:()=>process.env.DISABLE_SDR!=='true',
  onError:e=>require('../utils/logger').error('Web update recovery: '+e.message),
});
module.exports={...coordinator,createCoordinator,health,restartFailure};
