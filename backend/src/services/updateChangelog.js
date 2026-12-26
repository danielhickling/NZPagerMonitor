'use strict';
// Read committed release notes only. The public NZ repository and exact SHA
// are fixed by the server-side Git check. No checkout, fetch into Git, or
// installation happens here. Notes are optional, not an update safety gate.
const {REPOSITORY,SHA,gitEnvironment}=require('./nzUpdate');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const BUILD=/^\d{8}-\d{3}$/;
const NOTES_PATH='docs/alnz/CHANGELOG_ALNZ.md';
const MAX_BYTES=256*1024,MAX_RELEASES=20,MAX_ITEMS=40,MAX_ITEM=1200;
const cache=new Map(),inflight=new Map();
function parseChangelog(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>MAX_BYTES)throw Error('Invalid changelog size');
  const entries=[];let current=null,previous=null;
  for(const raw of text.split(/\r?\n/)){
    const line=raw.replace(/[\x00-\x1f\x7f]/g,' ').trimEnd();
    const h=/^## (\d{8}-\d{3})\s*$/.exec(line);
    if(h){
      if(previous&&previous<=h[1])throw Error('Out-of-order or duplicate build');
      previous=h[1];current={build:h[1],changes:[],truncated:false};entries.push(current);
      continue;
    }
    if(/^## /.test(line)){current=null;continue;}
    if(!current||!line.trim())continue;
    if(/^[-*]\s+/.test(line)){
      if(current.changes.length>=MAX_ITEMS){current.truncated=true;continue;}
      const item=line.replace(/^[-*]\s+/,'');
      if(item.length>MAX_ITEM)current.truncated=true;
      current.changes.push(item.slice(0,MAX_ITEM));
    }else if(/^\s+/.test(line)&&current.changes.length&&!current.truncated){
      const i=current.changes.length-1,joined=current.changes[i]+' '+line.trim();
      if(joined.length>MAX_ITEM)current.truncated=true;
      current.changes[i]=joined.slice(0,MAX_ITEM);
    }
  }
  if(!entries.length||entries.some(e=>!e.changes.length))throw Error('No complete release notes');
  return entries;
}
function selectChanges(entries,installedBuild,remoteBuild){
  if(!BUILD.test(remoteBuild||'')||entries[0]?.build!==remoteBuild)throw Error('Release metadata mismatch');
  const from=entries.findIndex(e=>e.build===installedBuild);
  if(from<0)return {status:'baseline_unknown',releases:entries.slice(0,1),truncated:false};
  if(from===0)return {status:'same_build',releases:[],truncated:false};
  const releases=entries.slice(0,Math.min(from,MAX_RELEASES));
  return {status:'available',releases,truncated:from>MAX_RELEASES||releases.some(e=>e.truncated)};
}
async function readResponse(url,maxBytes,fetcher=fetch){
  const res=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(5000),headers:{Accept:'text/plain'}});
  if(!res.ok||!res.body){await res.body?.cancel();throw Error('Notes unavailable');}
  const reader=res.body.getReader();const chunks=[];let n=0;
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      n+=value.byteLength;if(n>maxBytes)throw Error('Notes too large');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks,n).toString('utf8');
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function readRemote(sha,fetcher=fetch){
  if(!SHA.test(sha||''))throw Error('Invalid commit');
  const base='https://raw.githubusercontent.com/'+REPOSITORY+'/'+sha+'/';
  const [meta,notes]=await Promise.all([readResponse(base+'NZ_BUILD',64,fetcher),readResponse(base+NOTES_PATH,MAX_BYTES,fetcher)]);
  const build=meta.trim(),entries=parseChangelog(notes);
  if(!BUILD.test(build)||entries[0].build!==build)throw Error('Release metadata mismatch');
  return {build,entries};
}
function cachedRemote(sha){
  if(cache.has(sha))return Promise.resolve(cache.get(sha));
  if(inflight.has(sha))return inflight.get(sha);
  const work=readRemote(sha).then(value=>{
    cache.set(sha,value);while(cache.size>4)cache.delete(cache.keys().next().value);return value;
  }).finally(()=>inflight.delete(sha));
  inflight.set(sha,work);return work;
}
async function readLocal(root,sha){
  if(!SHA.test(sha||''))throw Error('Invalid installed commit');
  const {stdout}=await exec('git',['-C',root,'show',sha+':'+NOTES_PATH],{
    env:gitEnvironment(),timeout:4000,maxBuffer:MAX_BYTES
  });
  return parseChangelog(stdout);
}
async function getChangelog(root,info,{local=readLocal,remote=cachedRemote}={}){
  const result={installed:null,latestBuild:null,status:'unavailable',releases:[],truncated:false};
  if(!BUILD.test(info.nzBuild||'')||!SHA.test(info.localCommits||''))return result;
  const head=info.remoteInfo?.sha;
  const installed=local(root,info.localCommits).then(entries=>entries.find(e=>e.build===info.nzBuild)||null).catch(()=>null);
  // No public network request is needed when the checked commit is current.
  if(head===info.localCommits){
    result.installed=await installed;result.latestBuild=info.nzBuild;
    result.status=result.installed?'current':'unavailable';return result;
  }
  if(!SHA.test(head||'')){result.installed=await installed;return result;}
  const [current,next]=await Promise.all([installed,remote(head).catch(()=>null)]);
  result.installed=current;
  if(next){
    try{
      const selected=selectChanges(next.entries,info.nzBuild,next.build);
      Object.assign(result,selected,{latestBuild:next.build});
    }catch(_){}
  }
  return result;
}
module.exports={parseChangelog,selectChanges,readResponse,readRemote,getChangelog,NOTES_PATH};
