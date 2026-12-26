'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const R=require('../../backend/src/services/dependencyRuntime');
const M=require('../../tools/nz/dependency-maintenance');
const sha='a'.repeat(40), object='b'.repeat(40), id='stack-'+'c'.repeat(24), id2='stack-'+'d'.repeat(24);
const policy=R.PACKAGES.map(p=>p+':\n  Installed: 1.0-1\n  Candidate: 1.0-2\n').join('\n');
const tags=[
  sha+'\trefs/tags/1.6.9',
  object+'\trefs/tags/v1.6.10',
  sha+'\trefs/tags/9.0.0-rc1',
  sha+'\trefs/tags/1.6.10^{}',
  sha+'\trefs/heads/master',
  'invalid\trefs/tags/999.0.0',
].join('\n');
const manifest={schema:1,decoderTag:'1.6.10',decoderTagObject:object,decoderCommit:sha,arch:'arm64',packages:Object.fromEntries(R.PACKAGES.map(p=>[p,'1.0-2']))};
function dir(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nz-stack-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
function makeStack(base,which=id){
  const d=path.join(base,which);
  for(const f of ['bin/multimon-ng','bin/gen-ng','rtl/usr/bin/rtl_fm','rtl/usr/bin/rtl_test',
    'rtl/usr/lib/aarch64-linux-gnu/librtlsdr.so.0','rtl/usr/lib/aarch64-linux-gnu/libusb-1.0.so.0']){
    const full=path.join(d,f);
    fs.mkdirSync(path.dirname(full),{recursive:true});
    fs.writeFileSync(full,'synthetic fixture',{mode:0o700});
  }
  fs.writeFileSync(path.join(d,'manifest.json'),JSON.stringify(manifest));
  return d;
}
test('stable numeric upstream tags only; native pinned candidate versions',()=>{
  const plan=M.candidatePlan(tags,policy,'arm64');
  assert.deepEqual(plan.decoder,{tag:'1.6.10',ref:'v1.6.10',object});
  assert.equal(M.compareTags('1.6.9','1.6.10'),-1);
  assert.equal(M.samePlan(manifest,plan),true);
  assert.equal(M.samePlan({...manifest,decoderTagObject:sha},plan),false);
  assert.throws(()=>M.latestStableTag(sha+'\trefs/tags/2.0.0-rc1'),/No stable/);
  assert.throws(()=>M.latestStableTag(tags+'\n'+sha+'\trefs/tags/1.6.10'),/Ambiguous/);
  assert.throws(()=>M.candidatePlan(tags,policy.replace('Candidate: 1.0-2','Candidate: (none)'),'arm64'),/Missing/);
  assert.throws(()=>M.candidatePlan(tags,policy,'arm'),/supported only/);
});
test('refuse unknown versions, decoder and package downgrades, and moved accepted tag',()=>{
  const plan=M.candidatePlan(tags,policy,'arm64');
  const stack={id,manifest}, ge=(candidate,old)=>candidate>=old;
  M.assertNotDowngraded(plan,stack,'1.6.9',ge);
  assert.throws(()=>M.assertNotDowngraded(plan,stack,'1.7.0',ge),/downgrade/);
  assert.throws(()=>M.assertNotDowngraded(plan,stack,'custom',ge),/unknown/);
  assert.throws(()=>M.assertNotDowngraded(plan,{id,manifest:{...manifest,decoderTagObject:sha}},'1.6.10',ge),/moved/);
  assert.throws(()=>M.assertNotDowngraded({...plan,packages:{...plan.packages,'rtl-sdr':'1.0-1'}},stack,'1.6.10',ge),/downgrade rtl-sdr/);
  assert.throws(()=>M.assertNotDowngraded({...plan,hostVersions:{}},{id:'system'},'1.6.10',ge),/unknown/);
});
test('decoder help accepts the upstream exit 2 only with a valid informational banner',t=>{
  const base=dir(t), file=path.join(base,'multimon-ng');
  const runtime={id,mode:'managed',files:{'multimon-ng':file}};
  function fixture(version,exit,protocols='POCSAG512 POCSAG1200 POCSAG2400 FLEX FLEX_NEXT',usage=true){
    fs.writeFileSync(file,'#!/bin/sh\n[ "$1" = "-h" ] || exit 99\nprintf "%s\\n" "multimon-ng '+version+'" "Available demodulators: '+protocols+'" '+(usage?'"Usage: multimon-ng [file] ..." ':'')+'>&2\nexit '+exit+'\n',{mode:0o700});
  }
  for(const version of ['1.3.1','1.6.1']){
    fixture(version,2);
    assert.deepEqual(M.decoderHelp(runtime),{version,flexNext:true});
  }
  for(const exit of [0,1]){
    fixture('1.6.1',exit);
    assert.equal(M.decoderHelp(runtime).version,'1.6.1');
  }
  fixture('1.6.1',2,'POCSAG512 FLEX');
  assert.deepEqual(M.decoderHelp(runtime),{version:'1.6.1',flexNext:false});
  fixture('invalid',2);
  assert.throws(()=>M.decoderHelp(runtime),/Unrecognised.*help/);
  // A generic failure or malformed/truncated banner is still rejected.
  fs.writeFileSync(file,'#!/bin/sh\necho "decoder failed" >&2\nexit 2\n');
  assert.throws(()=>M.decoderHelp(runtime),/Unrecognised.*help/);
  fixture('1.6.1',2,'POCSAG512 FLEX_NEXT',false);
  assert.throws(()=>M.decoderHelp(runtime),/Unrecognised.*help/);
  fixture('1.6.1',3);
  assert.throws(()=>M.decoderHelp(runtime),/multimon-ng failed \(3\)/);
});
test('private selection captures only validated runtime, commands and libraries',t=>{
  const base=dir(t);
  assert.deepEqual(R.readSelection(base),R.systemSelection());
  makeStack(base);
  R.writeSelection(base,{active:id,previous:'system',pending:true});
  const stack=R.loadStack(base,id,'arm64');
  assert.equal(stack.mode,'managed');
  assert.deepEqual(stack.manifest,manifest);
  const env={PATH:'/usr/bin',LD_LIBRARY_PATH:'/host/lib'};
  assert.equal(R.commandFor('multimon-ng',stack,env).env,env);
  assert.equal(R.commandFor('rtl_fm',stack,env).env.LD_LIBRARY_PATH,stack.libDirs.join(':'));
  assert.equal(R.commandFor('rtl_airband',stack,env).file,'rtl_airband');
  assert.equal(R.commandFor('rtl_test',stack,env).file,path.join(base,id,'rtl/usr/bin/rtl_test'));
  assert.equal(env.LD_LIBRARY_PATH,'/host/lib');
  assert.equal(R.readSelection(base).pending,true);
  assert.equal(fs.statSync(path.join(base,'selection.json')).mode & 0o777,0o600);
  assert.throws(()=>R.writeSelection(base,{active:'../../real',previous:null,pending:false}),/Invalid/);
  assert.throws(()=>R.writeSelection(base,{active:id,previous:id,pending:false}),/Invalid/);
  assert.throws(()=>R.loadStack(base,id,'x64'),/manifest/);
  fs.unlinkSync(path.join(base,id,'rtl/usr/bin/rtl_test'));
  fs.symlinkSync('/bin/sh',path.join(base,id,'rtl/usr/bin/rtl_test'));
  assert.throws(()=>R.loadStack(base,id,'arm64'),/outside/);
});
test('invalid or missing selected stack fails closed with explicit fallback',t=>{
  const base=dir(t);
  R.writeSelection(base,{active:id,previous:'system',pending:true});
  const status=R.startupRuntime(base);
  assert.equal(status.mode,'fallback');
  assert.equal(status.id,'system');
  assert.match(status.error,/Invalid or missing/);
  assert.equal(R.commandFor('multimon-ng',status).file,'multimon-ng');
});
const text='NZPM SYNTHETIC TEST',cap='12345';
const flex=(p='FLEX_NEXT',payload=text)=>p==='FLEX_NEXT'
  ?p+'|2026-01-01 12:00:00+00:00|1600/2|04.001.A|0000012345|S|ALN|K.0/3.N12.R0.K+.SIG+|'+payload
  :'FLEX|2026-01-01 12:00:00|1600/2/K/A|00.000|000012345|ALN|'+payload;
test('actual live parser checks exact protocol, CAPCODE, function and payload',()=>{
  assert.equal(M.acceptedFixture(flex(),'FLEX',cap,text),true);
  assert.equal(M.acceptedFixture(flex('FLEX_NEXT','BAD'),'FLEX',cap,text),false);
  assert.equal(M.acceptedFixture(flex().replace('|S|ALN|','|S|NUM|'),'FLEX',cap,text),false);
  assert.equal(M.acceptedFixture(flex().replace('K.0/3.N12.R0.K+.SIG+','PARTIAL.N5.K+'),'FLEX',cap,text),false);
  assert.equal(M.acceptedFixture('POCSAG1200: Address: 12345 Function: 3 Alpha: '+text+'<NUL>','POCSAG1200',cap,text),true);
  assert.equal(M.acceptedFixture('POCSAG1200: Address: 12345 Function: 3 Alpha: '+text,'POCSAG512',cap,text),false);
});
test('candidate smoke sequence uses generated file via stdin, all five demodulators, refuses false match',t=>{
  const base=dir(t);let generated='',rate='',tested=[];
  function fake(file,args,opts){
    if(file==='generator'){
      fs.writeFileSync(args.at(-1),Buffer.from([1,2,3,4]));
      generated=args.includes('-P')?'pocsag':'flex';
      rate=args.includes('-B')?args[args.indexOf('-B')+1]:'';
      return {stdout:''};
    }
    assert.equal(file,'decoder');
    assert.deepEqual(opts.input,Buffer.from([1,2,3,4]));
    assert.equal(args.at(-1),'-');
    assert.ok(args.includes('POCSAG512')&&args.includes('POCSAG1200')&&args.includes('POCSAG2400'));
    if(generated==='pocsag'){
      tested.push('POCSAG'+rate);
      return {stdout:'POCSAG'+rate+': Address: '+cap+' Function: 3 Alpha: '+text+'\n'};
    }
    const type=args.includes('FLEX_NEXT')?'FLEX_NEXT':'FLEX';
    tested.push(type);return {stdout:flex(type)+'\n'};
  }
  M.smokeDecoder('decoder','generator',base,fake);
  assert.deepEqual(tested,['POCSAG512','POCSAG1200','POCSAG2400','FLEX','FLEX_NEXT']);
  assert.throws(()=>M.smokeDecoder('decoder','generator',base,(f,a,o)=>f==='decoder'&&generated==='flex'&&a.includes('FLEX_NEXT')?{stdout:flex('FLEX')}:fake(f,a,o)),/FLEX_NEXT/);
});
test('USB enumeration rejects missing descriptors or unidentified output',()=>{
  assert.deepEqual(M.parseEnumeration('Found 2 device(s):\n  0:  Test, SDR, SN: z\n  1:  Test, SDR, SN: a\n'),['a','z']);
  assert.deepEqual(M.parseEnumeration('No supported devices found'),[]);
  assert.throws(()=>M.parseEnumeration('Found 2 device(s):\n  0:  Test, SDR, SN: a'),/Incomplete/);
  assert.throws(()=>M.parseEnumeration('Not found'),/Unrecognised/);
});
const health=(runtime=id,n=2,ready=n)=>({ok:true,gitHash:sha,dependencyStack:runtime,dependencyMode:runtime==='system'?'system':'managed',sdr:{configured:n,ready}});
test('health must confirm running build, *all* local pipelines and selected runtime; no traffic threshold',async()=>{
  assert.equal(M.isHealthy(health(),sha,id,2),true);
  assert.equal(M.isHealthy(health(id,2,1),sha,id,2),false);
  assert.equal(M.isHealthy(health(id,1),sha,id,2),false);
  assert.equal(M.isHealthy(health(id2),sha,id,2),false);
  assert.equal(M.isHealthy({...health(),dependencyMode:'fallback'},sha,id,2),false);
  let calls=0;
  assert.equal(await M.waitHealthy(()=>{calls++;return health(id,2,calls===2?1:2)},sha,id,2,{pause:async()=>{},attempts:5,consecutive:3}),true);
  assert.equal(await M.waitHealthy(()=>health(id,2,1),sha,id,2,{pause:async()=>{},attempts:3,consecutive:2}),false);
});
test('activation records pending before restart, commits only after health, restores prior stack on failure',async t=>{
  const base=dir(t), before=R.systemSelection();
  let restartCount=0;
  await M.switchStack({base,before,next:id,restart:async()=>{
    restartCount++;assert.equal(R.readSelection(base).pending,true);assert.equal(R.readSelection(base).active,id);
  },verify:async stack=>stack===id});
  assert.deepEqual(R.readSelection(base),{active:id,previous:'system',pending:false});
  assert.equal(restartCount,1);
  const old=R.readSelection(base), order=[];
  await assert.rejects(M.switchStack({base,before:old,next:id2,restart:async()=>{
    order.push(R.readSelection(base).active);
  },verify:async (stack,recovery)=>stack===id&&recovery}),/previous dependency runtime restored/);
  assert.deepEqual(order,[id2,id]);
  assert.deepEqual(R.readSelection(base),old);
  await assert.rejects(M.switchStack({base,before:old,next:id2,restart:async()=>{throw new Error('systemctl failed');},verify:async()=>false}),/health is unconfirmed/);
  assert.deepEqual(R.readSelection(base),old);
});
test('frontend and native runtime integration do not grant web-root package management',()=>{
  const root=path.resolve(__dirname,'../..');
  const read=p=>fs.readFileSync(path.join(root,p),'utf8');
  const service=read('backend/src/services/sdr.js');
  assert.match(service,/spawnReceiver\('rtl_fm'/);
  assert.match(service,/spawnReceiver\('multimon-ng'/);
  assert.match(service,/spawn\('rtl_airband'/);
  assert.match(read('backend/src/services/rtlDevices.js'),/spawnReceiver\('rtl_test'/);
  assert.match(read('backend/src/index.js'),/dependencyStack: dependency.id/);
  assert.doesNotMatch(read('backend/src/routes/admin.js'),/dependency-maintenance|update-dependencies|apt-get/);
  assert.match(read('backend/src/services/webUpdateJob.js'),/--web-stage/);
  const script=read('tools/nz/update-dependencies.sh');
  assert.match(script,/lock_updates/);
  assert.match(script,/normal_user/);
  assert.match(script,/\[\[ -t 0 && -t 1 \]\]/);
  assert.doesNotMatch(script,/apt(-get)? (?:install|upgrade|dist-upgrade)|NOPASSWD:.*apt/);
  assert.match(read('update.sh'),/--with-dependencies/);
});
