'use strict';
// Read-only preflight for system and application-managed dependencies. No network, sudo or installs.
// A cached distribution candidate is not a promise of the latest upstream release.
const fs = require('fs/promises');
const {constants} = require('fs');
const path = require('path');
const {execFile} = require('child_process');
const {promisify} = require('util');
const run = promisify(execFile);
const {receiverCommand,runtimeStatus} = require('./dependencyRuntime');
const PACKAGES = ['multimon-ng','rtl-sdr','librtlsdr0','libusb-1.0-0','rtl-airband','nodejs','npm','python3'];
const BINARIES = ['multimon-ng','rtl_fm','rtl_test','rtl_airband','npm','python3'];

function parsePolicy(output) {
  const result = {};
  let name = null;
  for (const line of String(output).split('\n')) {
    const header = /^([a-z0-9][a-z0-9+.-]*)(?::[a-z0-9-]+)?:$/.exec(line);
    if (header) {name=PACKAGES.includes(header[1])?header[1]:null; if(name) result[name]={installed:null,candidate:null}; continue;}
    if (!name) continue;
    const version = /^\s+(Installed|Candidate):\s+(\S+)\s*$/.exec(line);
    if (version) result[name][version[1].toLowerCase()] = version[2]==='(none)'?null:version[2].slice(0,100);
  }
  return result;
}

function parseMultimonHelp(output) {
  const line = /^\s*multimon-ng\s+([0-9][\w.+~-]*)/mi.exec(output);
  const protocols = /Available demodulators:\s*([^\r\n]+)/i.exec(output)?.[1]?.split(/\s+/).filter(Boolean) || [];
  return {version:line?.[1]?.slice(0,100)||null,flexNext:protocols.length ? protocols.includes('FLEX_NEXT') : null};
}

async function command(file,args,{allowNonzero=false,env=process.env}={}) {
  try {
    const {stdout,stderr} = await run(file,args,{timeout:2500,maxBuffer:128*1024,env:{...env,LC_ALL:'C'}});
    return {text:stdout+'\n'+stderr,ok:true};
  } catch(e) {
    return {text:allowNonzero && typeof e.code==='number' && !e.killed ? (e.stdout||'')+'\n'+(e.stderr||'') : '',ok:false};
  }
}
async function executable(name) {
  // Names come only from the constant list; use the same PATH resolution as
  // the service, skipping empty/relative entries for this diagnostic.
  for (const dir of (process.env.PATH||'').split(path.delimiter).filter(p=>path.isAbsolute(p))) {
    const candidate=path.join(dir,name);
    try {
      await fs.access(candidate, constants.X_OK);
      if (!(await fs.stat(candidate)).isFile()) continue;
      return await fs.realpath(candidate);
    } catch (_) {}
  }
  return null;
}
async function getInventory() {
  const policy = await command('apt-cache',['policy',...PACKAGES],{allowNonzero:true});
  const versions = parsePolicy(policy.text);
  const binaries = await Promise.all(BINARIES.map(async name=>{
    const selected = receiverCommand(name);
    const managed = selected.file !== name;
    const location = managed ? selected.file : await executable(name);
    if (!location) return {name,path:null,owner:null,version:null};
    const ownerResult = managed ? {text:''} : await command('dpkg-query',['-S',location]);
    const owner = /^([a-z0-9+.-]+(?::[a-z0-9-]+)?):\s+\//m.exec(ownerResult.text)?.[1] || null;
    let version=null,flexNext=null;
    if (name==='multimon-ng') {
      const help = await command(location,['-h'],{allowNonzero:true,env:selected.env});
      ({version,flexNext}=parseMultimonHelp(help.text));
    } else if (name==='npm' || name==='python3') {
      const info = await command(location,['--version']);
      version = info.ok ? /^(?:Python )?([0-9][\w.+~-]*)\s*$/m.exec(info.text)?.[1] || null : null;
    }
    return {name,path:location,owner,version,flexNext,managed};
  }));
  return {checkedAt:new Date().toISOString(),node:process.version,platform:process.platform,arch:process.arch,
    runtime:runtimeStatus(),aptCacheAvailable:policy.ok||Object.keys(versions).length>0,
    packages:PACKAGES.map(name=>({name,...(versions[name]||{installed:null,candidate:null})})),binaries};
}

let cached = null, inFlight = null;
async function getDependencyInventory() {
  if (cached && Date.now()-Date.parse(cached.checkedAt)<20000) return cached;
  if (!inFlight) inFlight=getInventory().then(value=>cached=value).finally(()=>{inFlight=null;});
  return inFlight;
}
module.exports = {parsePolicy,parseMultimonHelp,getDependencyInventory};
