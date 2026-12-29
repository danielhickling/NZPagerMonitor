'use strict';
const { randomBytes }=require('node:crypto');
const M=require('./rfDiagnosticModel');
const stamp=()=>new Date().toISOString();
const active=new Set(['reserving','testing','restoring','cancelling']);
function createCoordinator({sdr,spawnReceiver,maintenance,now=Date.now,randomId=()=>randomBytes(12).toString('hex')}){
  let job=null,child=null,abortChild=null,cancelled=false,shutdown=false;
  const busy=()=>!!job&&active.has(job.phase);
  const status=()=>job?JSON.parse(JSON.stringify(job)):null;
  const cancel=()=>{
    if(!busy())throw new Error('No active RF diagnostic');
    cancelled=true;job.phase='cancelling';
    abortChild?.();
    return status();
  };
  const noteShutdown=()=>{
    shutdown=true;cancelled=true;
    try{child?.kill('SIGKILL');}catch(_){}
  };
  function runTool(name,args,seconds,{clock=false,consume=()=>{}}={}){
    return new Promise((resolve,reject)=>{
      let proc,timeout,force,buffer='',output='',err=false,invalid=false,settled=false,ended=false;
      const finish=(error,value)=>{
        if(settled)return;settled=true;clearTimeout(timeout);clearTimeout(force);
        if(child===proc){child=null;abortChild=null;}
        error?reject(error):resolve(value);
      };
      try{proc=spawnReceiver(name,args,{stdio:['ignore','pipe','pipe']});child=proc;}
      catch(_){return finish(new Error('Could not launch '+name));}
      const interrupt=()=>{
        if(force)return;
        try{proc.kill('SIGINT');}catch(_){}
        force=setTimeout(()=>{try{proc.kill('SIGKILL');}catch(_){}},3000);
      };
      abortChild=interrupt;
      const stopBad=()=>{if(!invalid){invalid=true;interrupt();}};
      const append=d=>{
        if(invalid)return;
        output+=d.toString();
        if(output.length>128000){output=output.slice(0,128000);stopBad();}
      };
      proc.stderr.on('data',append);
      if(clock)proc.stdout.on('data',append);
      else proc.stdout.on('data',d=>{
        if(invalid)return;
        buffer+=d.toString();
        if(buffer.length>128000){stopBad();return;}
        const lines=buffer.split('\n');buffer=lines.pop();
        try{for(const line of lines)if(line.trim())consume(line);}catch(_){stopBad();}
      });
      proc.on('error',()=>{err=true;});
      proc.on('close',(code,signal)=>{
        if(cancelled)return finish(new Error('Cancelled'));
        if(invalid||err||(!clock&&(code!==0||ended))||(clock&&!ended&&!cancelled)||(signal==='SIGKILL'))return finish(new Error(name+' failed or produced incomplete data'));
        try{if(!clock&&buffer.trim())consume(buffer);finish(null,output);}
        catch(_){finish(new Error('Invalid spectrum output'));}
      });
      timeout=setTimeout(()=>{ended=true;interrupt();},(seconds+(clock?0:15))*1000);
      // Cancel or shutdown can occur as soon as the job is reserved.
      if(cancelled)interrupt();
    });
  }
  async function execute(lease){
    let failure=null;
    try{
      await sdr.waitDiagnosticRelease(lease);
      const c=lease.candidate;
      if(job.kind==='clock'){
        if(cancelled)throw Error('Cancelled');
        const device=await sdr.diagnosticDevice(lease);
        if(cancelled)throw Error('Cancelled');
        job.phase='testing';job.stage=1;job.stageStartedAt=stamp();
        const output=await runTool('rtl_test',['-d',String(device),'-p'],job.seconds,{clock:true});
        await sdr.diagnosticDevice(lease);
        job.clock=M.parseClock(output);
        if(job.clock.cumulativePpm===null)throw Error('Insufficient clock measurements');
      }else{
        const f=c.frequencyHz;
        const ppm=Number(c.ppm);
        if(!Number.isInteger(ppm)||Math.abs(ppm)>1000)throw Error('Invalid configured PPM');
        for(const gain of M.GAINS){
          if(cancelled)throw Error('Cancelled');
          const device=await sdr.diagnosticDevice(lease);
          if(cancelled)throw Error('Cancelled');
          job.phase='testing';job.stage=job.stages.length+1;job.stageStartedAt=stamp();job.gain=gain;
          const rows=[];
          // Offset the scan center from the assigned channel (DC artifact).
          await runTool('rtl_power',['-d',String(device),'-f',`${f-100000}:${f+200000}:500`,'-g',String(gain),'-p',String(ppm),'-i','1','-e',job.seconds+'s','-'],job.seconds,{consume:line=>{
            const row=M.parsePowerRow(line);
            if(!row||rows.length>job.seconds+20)throw Error('Invalid or excessive spectrum rows');
            rows.push(row);
          }});
          await sdr.diagnosticDevice(lease);
          job.stages.push({gain,...M.analyzeRows(rows,f,job.seconds)});
        }
        job.recommendedGain=M.recommend(job.stages);
      }
    }catch(e){failure=e.message;}
    finally{
      job.phase='restoring';
      let restored=false;
      if(!shutdown)try{restored=await sdr.releaseDiagnostic(lease);}catch(_){}
      job.restored=restored;
      job.finishedAt=stamp();
      job.phase=shutdown?'interrupted':!restored?'failed':cancelled?'cancelled':failure?'failed':'done';
      job.error=!restored?'Receiver reception could not be verified after diagnostic. Check SDR Control; restart if necessary.':failure&&!cancelled?failure:null;
      if(job.phase!=='done')job.recommendedGain=null;
    }
  }
  function start(body,attached){
    if(busy()||shutdown||maintenance())throw new Error('Another diagnostic or system maintenance is active');
    const {source,kind,seconds,confirm}=body||{};
    if(typeof source!=='string'||source.length>128||!['spectrum','clock'].includes(kind)||!M.DURATIONS.includes(seconds)||confirm!==true)
      throw new Error('Choose a receiver, valid test duration and confirm reception interruption');
    const lease=sdr.reserveDiagnostic(source,attached);
    cancelled=false;
    const c=lease.candidate;
    job={id:randomId(),phase:'reserving',source:c.source,serial:c.serial,frequency:c.frequency,frequencyHz:c.frequencyHz,
      configuredGain:c.gain,configuredPpm:c.ppm,kind,seconds,stage:0,stages:[],recommendedGain:null,startedAt:stamp(),restored:null,error:null};
    // Continue server-side when the browser disconnects.
    setImmediate(()=>void execute(lease));
    return status();
  }
  return {busy,status,start,cancel,noteShutdown};
}
const coordinator=createCoordinator({
  sdr:{
    reserveDiagnostic:(...a)=>require('./sdr').reserveDiagnostic(...a),
    waitDiagnosticRelease:(...a)=>require('./sdr').waitDiagnosticRelease(...a),
    diagnosticDevice:(...a)=>require('./sdr').diagnosticDevice(...a),
    releaseDiagnostic:(...a)=>require('./sdr').releaseDiagnostic(...a)
  },
  spawnReceiver:(...a)=>require('./dependencyRuntime').spawnReceiver(...a),
  maintenance:()=>require('./webUpdateJob').busy()
});
module.exports={...coordinator,createCoordinator};
