'use strict';
// Native service only: use a private, versioned runtime selected at startup or by
// the verified local receiver maintenance coordinator. Never change the global PATH or LD_LIBRARY_PATH or affect clients.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const STACK_ID = /^stack-[a-f0-9]{24}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const SHA = /^[a-f0-9]{40}$/;
const PACKAGES = ['rtl-sdr', 'librtlsdr0', 'libusb-1.0-0'];
const TRIPLETS = {arm64:'aarch64-linux-gnu',x64:'x86_64-linux-gnu'};
const home = (()=>{try{return os.userInfo().homedir;}catch(_){return os.homedir();}})();
const root = path.join(home,'.local/state/nz-pager-monitor/dependencies');
const filename = base => path.join(base,'selection.json');
const systemSelection = () => ({active:'system',previous:null,pending:false});
const validId = id => id==='system' || (typeof id==='string' && STACK_ID.test(id));
const validVersion = v => typeof v==='string' && /^[0-9][A-Za-z0-9.+:~\-]{0,99}$/.test(v);

function validateSelection(value) {
  if (!value || !validId(value.active) || (value.previous!==null && !validId(value.previous)) ||
      typeof value.pending!=='boolean' || value.previous===value.active ||
      (value.pending && value.previous===null) ||
      (value.webJob!==undefined && (!value.pending || !/^[a-f0-9]{24}$/.test(value.webJob)))) throw new Error('Invalid dependency selection');
  return {active:value.active,previous:value.previous,pending:value.pending,...(value.webJob?{webJob:value.webJob}:{})};
}
function readSelection(base=root) {
  let stat;
  try {stat=fs.lstatSync(filename(base));}
  catch(e) {if(e.code==='ENOENT') return systemSelection(); throw e;}
  if (!stat.isFile() || stat.size>4096) throw new Error('Invalid dependency selection file');
  return validateSelection(JSON.parse(fs.readFileSync(filename(base),'utf8')));
}
function privateRoot(base=root) {
  fs.mkdirSync(base,{recursive:true,mode:0o700});
  const stat=fs.lstatSync(base);
  if (!stat.isDirectory() || (stat.mode & 0o077)!==0 || stat.uid!==process.getuid()) throw new Error('Dependency directory must be private and owned by service user');
  return base;
}
function writeSelection(base,value) {
  const selection=validateSelection(value);
  privateRoot(base);
  const tmp=path.join(base,'.selection-'+crypto.randomBytes(12).toString('hex'));
  try {
    const fd=fs.openSync(tmp,'wx',0o600);
    try {fs.writeFileSync(fd,JSON.stringify(selection)+'\n'); fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
    fs.renameSync(tmp,filename(base));
    const fdDir=fs.openSync(base,'r');
    try {fs.fsyncSync(fdDir);} finally {fs.closeSync(fdDir);}
  } finally {if(fs.existsSync(tmp)) fs.unlinkSync(tmp);}
  return selection;
}
function validateManifest(value,arch=process.arch) {
  if (!value || value.schema!==1 || !VERSION.test(value.decoderTag||'') || !SHA.test(value.decoderCommit||'') ||
    !SHA.test(value.decoderTagObject||'') || value.arch!==arch || !TRIPLETS[arch] ||
    !value.packages || !PACKAGES.every(p=>validVersion(value.packages[p]))) throw new Error('Invalid dependency manifest');
  return {schema:1,decoderTag:value.decoderTag,decoderCommit:value.decoderCommit,decoderTagObject:value.decoderTagObject,
    arch,packages:Object.fromEntries(PACKAGES.map(p=>[p,value.packages[p]]))};
}
function safeFile(dir,rel,executable=false) {
  const file=fs.realpathSync(path.join(dir,rel)), top=fs.realpathSync(dir);
  if(!file.startsWith(top+path.sep) || !fs.statSync(file).isFile()) throw new Error('Managed dependency file is outside its stack');
  if(executable) fs.accessSync(file,fs.constants.X_OK);
  return file;
}
function loadStack(base,id,arch=process.arch) {
  if(id==='system') return {id,mode:'system',manifest:null};
  if(!STACK_ID.test(id)) throw new Error('Invalid dependency ID');
  const dir=path.join(base,id);
  if(!fs.lstatSync(dir).isDirectory()) throw new Error('Invalid dependency stack directory');
  const manifestPath=safeFile(dir,'manifest.json');
  const manifest=validateManifest(JSON.parse(fs.readFileSync(manifestPath,'utf8')),arch);
  const triplet=TRIPLETS[arch];
  const libDirs=[path.join(dir,'rtl/usr/lib',triplet),path.join(dir,'rtl/lib',triplet)];
  // Debian versions may use /lib or /usr/lib. Actual library resolution is
  // verified by the candidate check before activation.
  for (const name of ['librtlsdr.so.0','libusb-1.0.so.0']) {
    if (!libDirs.some(d=>{try {safeFile(dir,path.relative(dir,path.join(d,name)));return true;}catch(_){return false;}})) throw new Error('Missing managed SDR library');
  }
  let power;try{power=safeFile(dir,'rtl/usr/bin/rtl_power',true);}catch(_){}
  return {id,mode:'managed',manifest,libDirs,
    files:{'multimon-ng':safeFile(dir,'bin/multimon-ng',true),
      rtl_fm:safeFile(dir,'rtl/usr/bin/rtl_fm',true),rtl_test:safeFile(dir,'rtl/usr/bin/rtl_test',true),...(power?{rtl_power:power}:{})}};
}
function startupRuntime(base=root) {
  try {
    const selection=readSelection(base);
    // A web activation that was interrupted must not boot into an unverified candidate.
    return {...loadStack(base,selection.webJob?selection.previous:selection.active),pending:selection.pending,previous:selection.previous,error:selection.webJob?'Interrupted activation; using previous runtime.':null};
  } catch (_) {
    // An invalid selection never runs an arbitrary file. Keep receiving with
    // the original system tools and report the fault; activation cannot pass.
    return {id:'system',mode:'fallback',manifest:null,pending:false,previous:null,error:'Invalid or missing managed dependency stack; using system tools. Review over SSH.'};
  }
}
function commandFor(name,runtime,env=process.env) {
  if(runtime.mode!=='managed'||!Object.hasOwn(runtime.files,name)) return {file:name,env};
  const isRtl=name==='rtl_fm'||name==='rtl_test'||name==='rtl_power';
  return {file:runtime.files[name],env:isRtl?{...env,LD_LIBRARY_PATH:runtime.libDirs.join(path.delimiter)}:env};
}
let runtime=startupRuntime();
function selectRuntime(id) {runtime={...loadStack(root,id),error:null};}
function receiverCommand(name) {return commandFor(name,runtime);}
function spawnReceiver(name,args,options={}) {
  const {file,env}=receiverCommand(name);
  return spawn(file,args,{...options,env});
}
function runtimeStatus() {
  let selected;
  try {selected=readSelection();} catch (_) {selected=null;}
  return {id:runtime.id,mode:runtime.mode,manifest:runtime.manifest,
    selected:selected?.active||null,pending:selected?.pending??runtime.pending,
    previous:selected?selected.previous:runtime.previous,error:runtime.error};
}
module.exports={root,PACKAGES,TRIPLETS,VERSION,SHA,STACK_ID,validVersion,readSelection,writeSelection,
  privateRoot,validateManifest,loadStack,startupRuntime,commandFor,receiverCommand,spawnReceiver,runtimeStatus,systemSelection,validateSelection,selectRuntime};
