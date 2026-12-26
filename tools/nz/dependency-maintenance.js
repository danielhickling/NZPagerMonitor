'use strict';
// Run only from the checked, locked native maintenance script.
// This program never installs an OS package or writes system directories.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {createLineParser} = require('../../backend/src/utils/decoderLine');
const R = require('../../backend/src/services/dependencyRuntime');
const {parsePolicy,parseMultimonHelp} = require('../../backend/src/services/dependencyInventory');
const PROJECT = path.resolve(__dirname,'../..');
const UPSTREAM = 'https://github.com/EliasOenal/multimon-ng.git';
const ARCH = {arm64:'arm64',x64:'amd64'};
const {isHealthy,waitHealthy}=require('../../backend/src/services/dependencyHealth');
const ID = '12345';
const PAYLOAD = 'NZPM SYNTHETIC TEST';
const STABLE_REF = /^refs\/tags\/(v?(\d{1,4}\.\d{1,4}\.\d{1,4}))$/;
const time = {query:45_000,download:180_000,build:600_000};

function run(file,args,options={}) {
  const {accept=[0],inherit=false,timeout=time.query,env=process.env,...other}=options;
  const r=spawnSync(file,args,{encoding:'utf8',maxBuffer:8*1024*1024,timeout,
    stdio:inherit?'inherit':['pipe','pipe','pipe'],...other,env:{...env,LC_ALL:'C'}});
  if(r.error||!accept.includes(r.status)) throw new Error(`${path.basename(file)} failed (${r.error?.code||r.signal||r.status})`);
  return {text:(r.stdout||'')+'\n'+(r.stderr||''),stdout:r.stdout||'',status:r.status};
}
function compareTags(a,b) {
  const x=a.split('.').map(Number), y=b.split('.').map(Number);
  for(let i=0;i<3;i++) if(x[i]!==y[i])return Math.sign(x[i]-y[i]);
  return 0;
}
function latestStableTag(output) {
  const found=[];
  for(const line of String(output).split('\n')){
    const [sha,ref,...extra]=line.trim().split(/\s+/);
    const m=STABLE_REF.exec(ref||'');
    if(m&&R.SHA.test(sha)&&!extra.length) found.push({tag:m[2],ref:m[1],object:sha});
  }
  found.sort((a,b)=>compareTags(b.tag,a.tag));
  if(!found.length)throw new Error('No stable numeric upstream release tags found');
  if(found[1]&&compareTags(found[0].tag,found[1].tag)===0&&found[0].object!==found[1].object)
    throw new Error('Ambiguous upstream tags for the same version');
  return found[0];
}
function samePlan(manifest,plan){
  return !!manifest&&manifest.decoderTag===plan.decoder.tag&&manifest.decoderTagObject===plan.decoder.object&&
    R.PACKAGES.every(p=>manifest.packages[p]===plan.packages[p]);
}
function candidatePlan(tagOutput,policyOutput,arch){
  const decoder=latestStableTag(tagOutput), versions=parsePolicy(policyOutput), packages={};
  if(!ARCH[arch])throw new Error('Native dependency update is supported only on arm64 and amd64');
  for(const p of R.PACKAGES){
    const version=versions[p]?.candidate;
    if(!R.validVersion(version))throw new Error('Missing trusted APT candidate for '+p);
    packages[p]=version;
  }
  return {decoder,packages,arch,hostVersions:versions};
}
// Keep the system's configured repositories, trusted keys and pinning, but
// never write global APT state or run host update/dpkg hooks.
function prepareApt(work){
  if(!/^\/[A-Za-z0-9_./-]+$/.test(work))throw new Error('Unsupported private APT directory');
  for(const d of ['lists/partial','cache/archives/partial','log'])fs.mkdirSync(path.join(work,d),{recursive:true,mode:0o700});
  const conf=path.join(work,'apt.conf');
  const dirs={'Dir::State::lists':'lists','Dir::State::extended_states':'extended_states','Dir::Cache':'cache',
    'Dir::Cache::archives':'cache/archives','Dir::Cache::pkgcache':'cache/pkgcache.bin','Dir::Cache::srcpkgcache':'cache/srcpkgcache.bin','Dir::Log':'log'};
  const config=Object.entries(dirs).map(([k,v])=>k+' "'+path.join(work,v)+'";');
  config.push('Dir::State::status "/var/lib/dpkg/status";',
    '#clear APT::Update::Pre-Invoke;','#clear APT::Update::Post-Invoke;','#clear APT::Update::Post-Invoke-Success;',
    '#clear DPkg::Pre-Invoke;','#clear DPkg::Post-Invoke;','#clear DPkg::Pre-Install-Pkgs;',
    'Acquire::AllowInsecureRepositories "false";','Acquire::AllowDowngradeToInsecureRepositories "false";',
    'APT::Get::AllowUnauthenticated "false";','APT::Update::Error-Mode "any";','Acquire::Languages "none";',
    'APT::Color "false";','Acquire::Retries "1";');
  fs.writeFileSync(conf,config.join('\n')+'\n',{mode:0o600,flag:'wx'});
  return conf;
}
function getPlan(apt=[]){
  const arch=process.arch;
  if(process.platform!=='linux'||!ARCH[arch]||run('dpkg',['--print-architecture']).stdout.trim()!==ARCH[arch])
    throw new Error('Expected native Debian-family arm64 or amd64 host');
  const tags=run('git',['ls-remote','--tags','--refs',UPSTREAM]).stdout;
  const policy=run('/usr/bin/apt-cache',[...apt,'policy',...R.PACKAGES]).stdout;
  return candidatePlan(tags,policy,arch);
}
function toolPath(name){
  for(const dir of (process.env.PATH||'').split(path.delimiter).filter(path.isAbsolute)){
    try{const f=fs.realpathSync(path.join(dir,name));fs.accessSync(f,fs.constants.X_OK);if(fs.statSync(f).isFile())return f;}catch(_){}
  }
  return null;
}
function decoderHelp(runtime){
  const c=R.commandFor('multimon-ng',runtime);
  // Upstream multimon-ng 1.3.1 and 1.6.1 return 2 for informational
  // help, not a decoder failure. Permit it only for this specific probe,
  // and require the actual version, demodulator list and usage banner.
  const help=run(c.file,['-h'],{env:c.env,accept:[0,1,2],timeout:10_000});
  const info=parseMultimonHelp(help.text);
  if(!R.VERSION.test(info.version||'')||info.flexNext===null||!/^\s*Usage:/mi.test(help.text))
    throw new Error('Unrecognised multimon-ng help output (exit '+help.status+'); cannot verify the decoder version');
  return info;
}
function assertNotDowngraded(plan,active,version,comparePackage){
  if(!R.VERSION.test(version||'')||compareTags(plan.decoder.tag,version)<0)
    throw new Error('Decoder version is unknown or upstream tag would downgrade it');
  if(active.manifest?.decoderTag===plan.decoder.tag&&active.manifest.decoderTagObject!==plan.decoder.object)
    throw new Error('An already accepted upstream tag has moved; review manually');
  for(const p of R.PACKAGES){
    const prior=[active.manifest?.packages[p],plan.hostVersions[p]?.installed].filter(Boolean);
    if(!prior.length)throw new Error('Installed SDR package version unknown: '+p);
    for(const old of prior) if(!comparePackage(plan.packages[p],old))throw new Error('APT candidate would downgrade '+p);
  }
}
function noDowngrade(plan,active){
  // Compare against both the active stack (if any) and retained host package
  // versions. Unknown source-built RTL tools require manual review, not replacement.
  console.log('► Checking current decoder version and downgrade safeguards.');
  const version=decoderHelp(active).version;
  console.log('Current multimon-ng version: '+version);
  if(active.mode==='system'){
    for(const name of ['rtl_fm','rtl_test']) {
      const f=toolPath(name);
      if(!f||!/^rtl-sdr(?::[a-z0-9-]+)?: /m.test(run('dpkg-query',['-S',f],{accept:[0,1]}).stdout))
        throw new Error('System RTL tools are not distribution-owned; review this custom installation manually');
    }
  }
  assertNotDowngraded(plan,active,version,(candidate,old)=>run('dpkg',['--compare-versions',candidate,'ge',old],{accept:[0,1]}).status===0);
}
function showPlan(plan,active){
  console.log('Current runtime: '+active.id);
  console.log('Latest stable decoder tag: '+plan.decoder.ref+' ('+plan.decoder.object.slice(0,12)+')');
  for(const p of R.PACKAGES)console.log(p+': '+(active.manifest?.packages[p]||plan.hostVersions[p]?.installed||'unknown')+' -> '+plan.packages[p]);
  console.log('Only local multimon-ng, rtl_fm and rtl_test will use the private runtime.');
}

function buildDecoder(plan,work,dir){
  const checkout=path.join(work,'multimon-ng'), build=path.join(work,'build');
  console.log('► Fetching the selected stable multimon-ng tag (not the development branch).');
  run('git',['-c','core.hooksPath=/dev/null','clone','--depth=1','--no-recurse-submodules','--branch',plan.decoder.ref,UPSTREAM,checkout],{timeout:time.download,inherit:true});
  const object=run('git',['-C',checkout,'rev-parse','refs/tags/'+plan.decoder.ref]).stdout.trim();
  const commit=run('git',['-C',checkout,'rev-parse','HEAD']).stdout.trim();
  const tagged=run('git',['-C',checkout,'rev-parse','refs/tags/'+plan.decoder.ref+'^{commit}']).stdout.trim();
  if(object!==plan.decoder.object||!R.SHA.test(commit)||commit!==tagged)throw new Error('The upstream tag changed during download');
  console.log('► Building decoder and test signal generator as the service user.');
  run('cmake',['-S',checkout,'-B',build,'-DCMAKE_BUILD_TYPE=Release','-DBUILD_GEN_NG=ON','-DX11_SUPPORT=OFF','-DPULSE_AUDIO_SUPPORT=OFF','-DSDL3_SCOPE=OFF'],{timeout:time.build,inherit:true});
  run('cmake',['--build',build,'--parallel','2','--target','multimon-ng','gen-ng'],{timeout:time.build,inherit:true});
  fs.mkdirSync(path.join(dir,'bin'),{mode:0o700});
  for(const name of ['multimon-ng','gen-ng']){
    const target=path.join(dir,'bin',name);
    fs.copyFileSync(path.join(build,name),target);
    fs.chmodSync(target,0o700);
  }
  return commit;
}
function extractRtl(plan,work,dir,apt=[]){
  const dest=path.join(dir,'rtl');
  fs.mkdirSync(dest,{mode:0o700});
  const arch=ARCH[plan.arch];
  for(const p of R.PACKAGES){
    console.log('► Downloading '+p+'='+plan.packages[p]+' from configured APT repositories.');
    const download=fs.mkdtempSync(path.join(work,'apt-'));
    run('/usr/bin/apt-get',[...apt,'-o','APT::Get::AllowUnauthenticated=false','-o','Acquire::AllowInsecureRepositories=false','download',p+':'+arch+'='+plan.packages[p]],{cwd:download,timeout:time.download,inherit:true});
    const files=fs.readdirSync(download).filter(f=>f.endsWith('.deb'));
    if(files.length!==1)throw new Error('Expected one native package archive');
    const deb=path.join(download,files[0]);
    for(const [field,value] of [['Package',p],['Version',plan.packages[p]],['Architecture',arch]]){
      if(run('dpkg-deb',['-f',deb,field]).stdout.trim()!==value)throw new Error('Package identity mismatch: '+p);
    }
    // Extract solely into the private stack; do not run maintainer scripts or dpkg -i.
    run('dpkg-deb',['-x',deb,dest],{timeout:time.download});
  }
}

function acceptedFixture(output,protocol,capcode,payload){
  const parse=createLineParser();
  return String(output).split(/\r?\n/).some(line=>{
    const p=parse(line.trim());
    return p&&p.protocol===protocol&&p.capcode===capcode&&p.funcbits===3&&p.message===payload&&!p.linkIncomplete;
  });
}
function smokeDecoder(decoder,generator,work,execute=run){
  // Generate locally to files, never send RF, use the live application's parser.
  const fixtures=[
    ...[512,1200,2400].map(rate=>({protocol:'POCSAG'+rate,demod:'POCSAG'+rate,args:['-P',PAYLOAD,'-A',ID,'-B',String(rate)]})),
    {protocol:'FLEX',demod:'FLEX',args:['-f',PAYLOAD,'-F',ID]},
    {protocol:'FLEX',demod:'FLEX_NEXT',args:['-f',PAYLOAD,'-F',ID]},
  ];
  const demodulators=['POCSAG512','POCSAG1200','POCSAG2400'];
  for(const fixture of fixtures){
    const raw=path.join(work,fixture.demod+'.raw');
    fs.rmSync(raw,{force:true});
    execute(generator,['-t','raw',...fixture.args,raw],{timeout:60_000});
    const sample=fs.readFileSync(raw);
    if(!sample.length||sample.length>4*1024*1024||sample.length%2)throw new Error('Invalid generated test sample');
    const enabled=[...demodulators,fixture.demod.startsWith('FLEX')?fixture.demod:'FLEX_NEXT'];
    const args=[...enabled.flatMap(d=>['-a',d]),'-t','raw','-q','-'];
    // Explicitly require the requested FLEX decoder prefix; a good line from
    // another demodulator must not mask a FLEX_NEXT failure.
    const out=execute(decoder,args,{input:sample,timeout:60_000}).stdout;
    const matching=out.split(/\r?\n/).filter(l=>fixture.demod==='FLEX_NEXT'?l.startsWith('FLEX_NEXT|'):
      fixture.demod==='FLEX'?/^FLEX[:|]/.test(l):l.startsWith(fixture.demod+':')).join('\n');
    if(!acceptedFixture(matching,fixture.protocol,ID,PAYLOAD))throw new Error('End-to-end decoder/parser test failed: '+fixture.demod);
    console.log('✓ Synthetic '+fixture.demod+' decoder-to-parser test');
  }
}
function parseEnumeration(text){
  if(/No supported devices found/i.test(text))return [];
  const m=/Found (\d+) device\(s\)/i.exec(text);
  if(!m)throw new Error('Unrecognised RTL-SDR device enumeration');
  const serials=[...String(text).matchAll(/^\s*\d+:\s*.+?,\s*.+?,\s*SN:\s*(\S+)/gm)].map(m=>m[1]).sort();
  if(serials.length!==Number(m[1]))throw new Error('Incomplete RTL-SDR device enumeration');
  return serials;
}
function enumerate(runtime){
  const cmd=R.commandFor('rtl_test',runtime);
  // rtl_test also matches serial prefixes/suffixes for numeric IDs. A
  // nonnumeric identifier longer than the USB string buffer cannot match.
  const impossible='nzpm-no-device-'+ 'x'.repeat(260);
  return parseEnumeration(run(cmd.file,['-d',impossible],{env:cmd.env,accept:[0,1,2,255],timeout:10_000}).text);
}
function verifyRtl(candidate,current){
  for(const name of ['rtl_fm','rtl_test']){
    const c=R.commandFor(name,candidate);
    const out=run('ldd',[c.file],{env:c.env}).stdout;
    if(/not found/i.test(out))throw new Error('Candidate '+name+' has unresolved library dependencies');
    for(const lib of ['librtlsdr.so.0','libusb-1.0.so.0']){
      const record=out.split('\n').map(l=>l.trim().split(/\s+/)).find(t=>t[0]===lib&&t[1]==='=>');
      if(!record||!record[2]||!candidate.libDirs.some(d=>{
        try {return fs.realpathSync(record[2]).startsWith(fs.realpathSync(d)+path.sep);}catch(_){return false;}
      }))throw new Error('Candidate '+name+' did not resolve the intended '+lib);
    }
  }
  const fm=R.commandFor('rtl_fm',candidate);
  const help=run(fm.file,['-h'],{env:fm.env,accept:[0,1,255],timeout:10_000}).text;
  if(!/rtl_fm/i.test(help)||!/(?:usage|use):/i.test(help))throw new Error('Unexpected rtl_fm help output');
  // Device descriptors only (deliberately invalid index). No tuning or USB claim.
  const before=enumerate(current), after=enumerate(candidate);
  if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('Candidate RTL device enumeration differs from current tools');
  console.log('✓ Candidate library resolution, rtl_fm CLI, and USB enumeration ('+after.length+' devices)');
}
function stage(plan,current,base,apt=[]){
  R.privateRoot(base);
  const id='stack-'+crypto.randomBytes(12).toString('hex');
  const dir=path.join(base,id);
  const work=fs.mkdtempSync(path.join(base,'.prepare-'));
  let complete=false,created=false;
  try{
    fs.mkdirSync(dir,{mode:0o700});created=true;
    const decoderCommit=buildDecoder(plan,work,dir);
    extractRtl(plan,work,dir,apt);
    const manifest={schema:1,decoderTag:plan.decoder.tag,decoderTagObject:plan.decoder.object,decoderCommit,arch:plan.arch,packages:plan.packages};
    fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{mode:0o600,flag:'wx'});
    const candidate=R.loadStack(base,id);
    const info=decoderHelp(candidate);
    if(info.version!==plan.decoder.tag||info.flexNext!==true)throw new Error('Candidate decoder version or FLEX_NEXT capability does not match selected tag');
    const decoder=candidate.files['multimon-ng'], generator=path.join(dir,'bin/gen-ng');
    smokeDecoder(decoder,generator,work);
    // Cross-check the existing independent generator where available. A
    // pre-existing compatible generator was installed on many native hosts.
    const reference=current.mode==='managed'?path.join(base,current.id,'bin/gen-ng'):toolPath('gen-ng');
    if(reference&&fs.existsSync(reference)){
      console.log('► Cross-checking with the previous signal generator.');
      smokeDecoder(decoder,reference,work);
    }
    verifyRtl(candidate,current);
    complete=true;
    return candidate;
  } finally {
    fs.rmSync(work,{recursive:true,force:true});
    if(created&&!complete)fs.rmSync(dir,{recursive:true,force:true});
  }
}
function health(){
  try{return JSON.parse(run('curl',['-fsS','--max-time','3','http://127.0.0.1:3000/health'],{timeout:5000}).stdout);}catch(_){return null;}
}
async function switchStack({base,before,next,restart,verify,write=R.writeSelection}){
  const pending={active:next,previous:before.active,pending:true};
  // Durable marker before restart, allowing recovery after an abrupt reboot.
  try{
    write(base,pending);
    await restart();
    if(!await verify(next,false))throw new Error('New runtime did not pass service/receiver health verification');
    write(base,{...pending,pending:false});
  }catch(e){
    let restored=false;
    try{write(base,before);await restart();restored=await verify(before.active,true);}catch(_){}
    if(!restored)throw new Error('Activation failed; attempted to restore previous selection but health is unconfirmed. Inspect the existing selection and follow the recovery guide.');
    throw new Error('Activation failed; previous dependency runtime restored and service health verified. '+e.message);
  }
}

async function main(mode){
  if(process.getuid()===0||!['--check','--apply','--rollback','--web-stage'].includes(mode)||process.argv.length!==3)
    throw new Error('Run the native dependency maintenance shell script as the service user');
  const base=R.root;
  const held=fs.fstatSync(9), lock=fs.statSync(path.join(path.dirname(base),'update.lock'));
  if(held.dev!==lock.dev||held.ino!==lock.ino)throw new Error('Run via update-dependencies.sh to acquire the maintenance lock');
  const sha=run('git',['-C',PROJECT,'rev-parse','HEAD']).stdout.trim();
  if(!R.SHA.test(sha))throw new Error('Cannot determine application Git commit');
  let interrupted=false;
  for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{interrupted=true;});
  const before=R.readSelection(base);
  const current=R.startupRuntime(base);
  let initial=health();
  // The combined application-update command can reach this point while the
  // restarted service is still settling its USB pipelines.
  if(mode!=='--rollback'&&!isHealthy(initial,sha,before.active)&&!before.pending&&current.mode!=='fallback'){
    console.log('Waiting briefly for the existing service and receivers to settle.');
    await waitHealthy(health,sha,before.active,null,{attempts:7,consecutive:1,abort:()=>interrupted});
    initial=health();
  }
  const configured=Number.isInteger(initial?.sdr?.configured)?initial.sdr.configured:null;
  const restart=()=>run('sudo',['-n','/usr/bin/systemctl','restart','pagermonitor'],{timeout:90_000,inherit:true});
  const verify=(id,recovery)=>waitHealthy(health,sha,id,configured,{abort:()=>!recovery&&interrupted});
  if(mode==='--rollback'){
    const target=before.previous;
    if(!target)throw new Error('No previous dependency selection recorded');
    R.loadStack(base,target);
    if(before.pending||current.mode==='fallback'||!isHealthy(initial,sha,before.active,configured)){
      // Emergency recovery: never return to the failed candidate if this restart
      // also fails. Keep the previous selection for manual service recovery.
      R.writeSelection(base,{active:target,previous:before.active,pending:false});
      restart();
      if(!await verify(target,true))throw new Error('Previous stack selected, but service health unconfirmed. Inspect systemctl/journalctl.');
    } else await switchStack({base,before,next:target,restart,verify});
    console.log('✓ Previous dependency stack restored: '+target);
    return;
  }
  if(before.pending||current.mode==='fallback')throw new Error('Unfinished or invalid dependency selection. Run --rollback or follow recovery guide first.');
  if(!isHealthy(initial,sha,before.active,configured))throw new Error('Running service or local receivers are not ready. Resolve current faults before updating.');
  let aptWork=null;
  try {
  if(mode==='--web-stage'){
    const job=require('../../backend/src/services/updateJobState').read();
    if(job?.id!==process.env.NZ_WEB_JOB_ID||job.phase!=='staging'||job.sha!==sha)
      throw new Error('Missing matching web maintenance job');
    R.privateRoot(base);
    aptWork=fs.mkdtempSync(path.join(base,'.apt-'));
    const conf=prepareApt(aptWork);
    delete process.env.APT_CONFIG;
    console.log('► Refreshing authenticated APT indexes in a private service-user cache.');
    run('/usr/bin/apt-get',['-c',conf,'update'],{timeout:time.build,inherit:true});
  }
  const apt=aptWork?['-c',path.join(aptWork,'apt.conf')]:[];
  const plan=getPlan(apt);
  noDowngrade(plan,current);
  showPlan(plan,current);
  if(samePlan(current.manifest,plan)){console.log('Managed stack already matches selected candidates. No restart required.');if(mode==='--web-stage')console.log('NZPM_DEP_RESULT '+JSON.stringify({candidate:null,before,configured}));return;}
  if(mode==='--check'){console.log('Read-only check. Use --apply to stage and test these candidates; APT cache may be stale.');return;}
  const candidate=stage(plan,current,base,apt);
  const latest=R.readSelection(base);
  if(interrupted||JSON.stringify(latest)!==JSON.stringify(before)||!isHealthy(health(),sha,before.active,configured)||
    run('git',['-C',PROJECT,'rev-parse','HEAD']).stdout.trim()!==sha||
    run('git',['-C',PROJECT,'status','--porcelain','--untracked-files=normal']).stdout.trim())throw new Error('Service or application changed during staging; candidate not activated.');
  if(mode==='--web-stage'){
    console.log('NZPM_DEP_RESULT '+JSON.stringify({candidate:candidate.id,before,configured}));
    return;
  }
  console.log('✓ All candidate checks passed. Restarting only PagerMonitor; waiting for all local receiver pipelines.');
  await switchStack({base,before,next:candidate.id,restart,verify});
  console.log('✓ Dependency stack active: '+candidate.id+' (multimon-ng '+candidate.manifest.decoderTag+')');
  console.log('Previous runtime retained: '+before.active+'. Verify authorised live reception; synthetic files and USB checks are not RF tests.');
  } finally {if(aptWork)fs.rmSync(aptWork,{recursive:true,force:true});}
}
module.exports={decoderHelp,prepareApt,latestStableTag,compareTags,candidatePlan,samePlan,assertNotDowngraded,acceptedFixture,smokeDecoder,parseEnumeration,isHealthy,waitHealthy,switchStack};
if(require.main===module)main(process.argv[2]).catch(e=>{console.error('Dependency maintenance: '+e.message);process.exitCode=1;});
