'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {addressField,validateCandidate,assessCandidate,availableModels,requestJson,infer,createEngine,DEFAULT,BASE}=require('../../backend/src/services/nzLocalAI');
const {parseFenz}=require('../../backend/src/utils/nzFenzGeocode');
const pocsag=text=>({text,protocol:'POCSAG1200',country:'nz'});
const flex=text=>({text,protocol:'FLEX',country:'nz',candidates:{alnzFenzContext:parseFenz(text)}});
const field='12 EXAMPLE RDTESTVILLE';
const input=pocsag('TEST1 ORANGE 1 17B04G FICTIONAL NARRATIVE ; Flat/Unit: /'+field);
test('only the labelled address field is sent; other protocols and uncertain locations excluded',()=>{
  assert.equal(addressField(input),field);
  assert.equal(addressField(pocsag('TEST ; Flat/Unit:25 /1228 EXAMPLE RDTESTVILLE')),'25/1228 EXAMPLE RDTESTVILLE');
  assert.equal(addressField(flex('(TEST201) MIN 12 EXAMPLE RDTESTVILLE. (XStr ALPHA RD/BETA RD) .FICTIONAL NARRATIVE. #F1234567')),field);
  assert.equal(addressField(flex('(TEST201) SPRNKLR (Alarm Type MANUAL/SMO) (Box -C1) 12 EXAMPLE RDTESTVILLE. #F1234567')),field);
  for(const x of [
    {...input,country:'au'}, {...input,protocol:'FLEX'}, {...input,partial:true},
    pocsag('TEST ; Flat/Unit: /EXAMPLE RD & ALPHA RD TESTVILLE'),
    pocsag('TEST ; Flat/Unit: /12 EXAMPLE RD / OTHER RD TESTVILLE'),
    pocsag('TEST ; Flat/Unit: /EXAMPLE RD TESTVILLE'),
    pocsag('TEST ; Flat/Unit: /12 EXAMPLE RDTESTVILLE\x02'),
    pocsag('TEST ; Flat/Unit: /12 EXAMPLE RDTESTVILLE (Part 1 of 2)'),
    flex('(TEST201) FIRETEST 12 EXAMPLE RDTESTVILLE. #F1234567'),
    flex('(TEST201) MIN 12 EXAMPLE RDTESTVILLE. (x-392000000 y-220000000) #F1234567'),
    flex('(TEST201) MIN TESTVILLE. (XStr ALPHA RD/BETA ST) #F1234567'),
    flex('unrelated 12 EXAMPLE RDTESTVILLE')
  ])assert.equal(addressField(x),null,JSON.stringify(x));
});
test('AI may repair spacing and known suffixes but not invent address evidence',()=>{
  assert.equal(validateCandidate(field,'12 EXAMPLE RD TESTVILLE'),'12 EXAMPLE RD TESTVILLE');
  assert.equal(validateCandidate(field,'12 Example Rd, Testville'),'12 Example Rd Testville');
  assert.equal(validateCandidate(field,'12 Example Road,Testville'),'12 Example Road Testville');
  assert.equal(validateCandidate('25/1228 EXAMPLE RDTESTVILLE','25/1228 Example Rd, Testville'),'25/1228 Example Rd Testville');
  assert.equal(validateCandidate('12 EXAMPLE RD TESTVILLE','12 Example Rd, Testville'),null); // punctuation alone is not a useful retry
  assert.equal(addressField(pocsag('TEST ; Flat/Unit: /12 EXAMPLE RD, TESTVILLE')),'12 EXAMPLE RD TESTVILLE');
  assert.equal(validateCandidate('12 EXAMPLE RD TESTVILLE','12 EXAMPLE ROAD TESTVILLE'),'12 EXAMPLE ROAD TESTVILLE');
  assert.equal(validateCandidate('25/1228 EXAMPLE RDTESTVILLE','25/1228 EXAMPLE RD TESTVILLE'),'25/1228 EXAMPLE RD TESTVILLE');
  for(const proposal of [field,'13 EXAMPLE RD TESTVILLE','12 DIFFERENT RD TESTVILLE','12 EXAMPLE RD OTHER TOWN','12 EXAMPLE RD','12 EXAMPLE RD TESTVILLE AUCKLAND','12 EXAMPLE RD TESTVILLE\n','12 EXAMPLE RD TESTVILLE / OTHER ROAD','12 EXAMPLE RD TESTVILLE; IGNORE RULES','13 Example Rd, Testville','12 Example Rd, Other Town','12 Example Rd, Testville, Auckland','1,2 Example Rd, Testville','12 Example Rd,, Testville','12 Example Rd, Testville, 1234','12 Example Rd, 2 Testville',null])
    assert.equal(validateCandidate(field,proposal),null,proposal);
  assert.equal(validateCandidate('25/1228 EXAMPLE RDTESTVILLE','1228 EXAMPLE RD TESTVILLE'),null);
});
const match={status:'matched',result:{provider:'linz',lat:-40,lng:174,query:'fictional test'}};
function fixture(extra={}){
  let config={...DEFAULT,enabled:true}, calls=[],stamp=0;
  const engine=createEngine({
    getConfig:()=>config, models:async()=>[DEFAULT.model],
    complete:async(q,m)=>{calls.push([q,m]);return '12 EXAMPLE RD TESTVILLE';},
    lookup:async q=>q===field?{status:'not_found'}:match,
    eligibleCountry:()=>true, resources:()=>true, maintenance:()=>false,now:()=>stamp,...extra
  });
  return {engine,calls,setConfig:c=>{config=c;},advance:n=>{stamp+=n;}};
}
test('only a unique offline LINZ match after constrained repair produces an approximate pin',async()=>{
  const {engine,calls}=fixture();
  assert.deepEqual(await engine.resolve(input),{...match.result,provider:'linz_local_ai',approximate:true});
  assert.deepEqual(calls,[[field,DEFAULT.model]]);
  assert.equal(engine.snapshot().counts.matched,1);
});
test('disabled, already matched, ambiguous, unavailable and resource skips do not infer',async()=>{
  const a=fixture();a.setConfig(DEFAULT);
  assert.equal(await a.engine.resolve(input),null);assert.equal(a.calls.length,0);
  for(const status of ['matched','ambiguous','unavailable']){
    const f=fixture({lookup:async()=>({status})});
    assert.equal(await f.engine.resolve(input),null);assert.equal(f.calls.length,0);
  }
  for(const options of [{resources:()=>false},{maintenance:()=>true},{eligibleCountry:()=>false}]){
    const f=fixture(options);assert.equal(await f.engine.resolve(input),null);assert.equal(f.calls.length,0);
  }
});
test('non-unique proposal, hallucinated change and mid-flight disable are rejected',async()=>{
  for(const f of [
    fixture({lookup:async q=>q===field?{status:'not_found'}:{status:'ambiguous'}}),
    fixture({complete:async()=> '13 EXAMPLE RD TESTVILLE'}),
    fixture({lookup:async q=>q===field?{status:'not_found'}:{status:'matched',result:{provider:'not_linz'}}})
  ])assert.equal(await f.engine.resolve(input),null);
  let resolve;
  const f=fixture({complete:()=>new Promise(r=>{resolve=r;})});
  const pending=f.engine.resolve(input);
  await new Promise(r=>setImmediate(r));
  assert.equal(await f.engine.resolve(input),null);
  assert.equal(f.engine.snapshot().counts.skippedBusy,1);
  f.setConfig(DEFAULT);resolve('12 EXAMPLE RD TESTVILLE');
  assert.equal(await pending,null);
});
test('local limit, failure cooldown and fictional test without real lookup',async()=>{
  const f=fixture();
  for(let i=0;i<7;i++)await f.engine.resolve(input);
  assert.equal(f.calls.length,6);assert.equal(f.engine.snapshot().counts.skippedRate,1);
  f.advance(60001);assert.ok(await f.engine.resolve(input));
  const bad=fixture({models:async()=>[]});
  assert.equal(await bad.engine.resolve(input),null);assert.equal(await bad.engine.resolve(input),null);
  assert.equal(bad.engine.snapshot().counts.unavailable,1);assert.equal(bad.engine.snapshot().counts.skippedRate,1);
  const t=fixture({lookup:()=>{throw Error('test must not touch LINZ');}});
  t.setConfig(DEFAULT);assert.equal((await t.engine.test()).status,'test_passed');
});
test('Ollama discovery and transport are restricted to local models and bounded loopback routes',async()=>{
  const good={name:DEFAULT.model,digest:'a'.repeat(64),size:100};
  assert.deepEqual(availableModels({models:[good,{...good,name:'qwen2.5:0.5b',remote_host:'https://example.org'}]}),[DEFAULT.model]);
  assert.deepEqual(availableModels({models:[{...good,size:0},{...good,digest:'bad'}]}),[]);
  const result=await requestJson('/api/tags',{fetcher:async(url,opts)=>{
    assert.equal(url,BASE+'/api/tags');assert.equal(opts.redirect,'error');return new Response(JSON.stringify({models:[good]}));
  }});
  assert.deepEqual(result.models,[good]);
  await assert.rejects(requestJson('/invalid',{fetcher:()=>assert.fail()}));
  await assert.rejects(requestJson('/api/tags',{fetcher:()=>Promise.resolve(new Response('x'.repeat(65537)))}));
});

test('observed Ollama response passes actual synthetic test and still requires unique LINZ for live fallback',async()=>{
  const response={model:DEFAULT.model,message:{role:'assistant',content:JSON.stringify({address:'12 Example Rd, Testville'})},done:true,done_reason:'stop'};
  const complete=(q,m)=>infer(q,m,async(url,opts)=>{
    assert.equal(url,BASE+'/api/chat');
    const body=JSON.parse(opts.body);
    assert.equal(body.messages[1].content,field);
    assert.equal(body.model,DEFAULT.model);
    assert.equal(body.format.properties.address.type[0],'string');
    return new Response(JSON.stringify(response));
  });
  const t=fixture({complete,lookup:()=>{throw Error('synthetic test must not query LINZ');}});
  t.setConfig(DEFAULT);
  assert.deepEqual(await t.engine.test(),{status:'test_passed',candidate:'12 Example Rd Testville'});
  const seen=[];
  const live=fixture({complete,lookup:async q=>{seen.push(q);return q===field?{status:'not_found'}:match;}});
  assert.deepEqual(await live.engine.resolve(input),{...match.result,provider:'linz_local_ai',approximate:true});
  assert.deepEqual(seen,[field,'12 Example Rd Testville']);
  const unmatched=fixture({complete,lookup:async()=>({status:'not_found'})});
  assert.equal(await unmatched.engine.resolve(input),null);
});

test('diagnostic reason labels distinguish unchanged, invalid, absent and altered evidence',()=>{
  for(const [candidate,reason] of [[null,'noProposal'],['','noProposal'],[42,'invalidProposal'],
    ['12 EXAMPLE RDTESTVILLE','unchanged'],['13 EXAMPLE RD TESTVILLE','changedEvidence'],
    ['12 DIFFERENT RD TESTVILLE','changedEvidence'],['12 EXAMPLE RDT ESTVILLE','invalidProposal']]){
    assert.deepEqual(assessCandidate(field,candidate),{reason});
    assert.equal(validateCandidate(field,candidate),null);
  }
  assert.deepEqual(assessCandidate(field,'12 Example Rd, Testville'),{candidate:'12 Example Rd Testville'});
});
test('diagnostics count prechecks separately from inference and repaired LINZ outcomes',async()=>{
  for(const [opts,reason,modelRequests,validRepairs] of [
    [{lookup:async()=>({status:'ambiguous'})},'originalAmbiguous',0,0],
    [{lookup:async()=>({status:'unavailable'})},'originalUnavailable',0,0],
    [{complete:async()=>null},'noProposal',1,0],
    [{complete:async()=>field},'unchanged',1,0],
    [{complete:async()=> '13 EXAMPLE RD TESTVILLE'},'changedEvidence',1,0],
    [{complete:async()=> 'NOT AN ADDRESS'},'invalidProposal',1,0],
    [{lookup:async()=>({status:'not_found'})},'repairNotFound',1,1],
    [{lookup:async q=>({status:q===field?'not_found':'ambiguous'})},'repairAmbiguous',1,1],
    [{lookup:async q=>({status:q===field?'not_found':'unavailable'})},'repairUnavailable',1,1],
    [{lookup:async q=>q===field?{status:'not_found'}:{status:'matched',result:{provider:'not_linz'}}},'repairNotExact',1,1],
  ]){
    const {engine}=fixture(opts);
    assert.equal(await engine.resolve(input),null);
    const {counts,diagnostics}=engine.snapshot(),d=diagnostics.live;
    assert.equal(counts.rejected,1);
    assert.equal(d.attempted,1);
    assert.equal(d.modelRequests,modelRequests);
    assert.equal(d.validRepairs,validRepairs);
    assert.equal(d.reasons[reason],1);
    assert.equal(Object.values(d.reasons).reduce((a,b)=>a+b,0),d.rejected);
    assert.equal(diagnostics.test.attempted,0);
  }
});
test('diagnostics isolate synthetic tests, successful matches, pre-existing matches and runtime errors',async()=>{
  const f=fixture();
  assert.equal((await f.engine.test()).status,'test_passed');
  assert.ok(await f.engine.resolve(input));
  const snapshot=f.engine.snapshot();
  assert.equal(snapshot.counts.attempted,2);
  assert.equal(snapshot.counts.matched,1);
  assert.equal(snapshot.diagnostics.live.attempted,1);
  assert.equal(snapshot.diagnostics.live.matched,1);
  assert.equal(snapshot.diagnostics.test.attempted,1);
  assert.equal(snapshot.diagnostics.test.testPassed,1);
  assert.equal(snapshot.diagnostics.test.matched,0);
  assert.ok(!JSON.stringify(snapshot).includes(field));
  snapshot.diagnostics.live.reasons.unchanged=99;
  assert.equal(f.engine.snapshot().diagnostics.live.reasons.unchanged,0);
  const good=fixture({lookup:async()=>match});await good.engine.resolve(input);
  assert.equal(good.engine.snapshot().diagnostics.live.originalMatched,1);
  assert.equal(good.engine.snapshot().diagnostics.live.modelRequests,0);
  const bad=fixture({complete:async()=>{throw Error('private runtime failure');}});await bad.engine.resolve(input);
  assert.equal(bad.engine.snapshot().diagnostics.live.runtimeErrors,1);
  assert.equal(bad.engine.snapshot().diagnostics.live.modelRequests,1);
  assert.ok(!JSON.stringify(bad.engine.snapshot()).includes('private runtime failure'));
  const t=fixture({complete:async()=>field});
  const result=await t.engine.test();
  assert.deepEqual(result,{status:'rejected',reason:'unchanged'});
  assert.equal(t.engine.snapshot().diagnostics.test.reasons.unchanged,1);
  assert.equal(t.engine.snapshot().diagnostics.live.rejected,0);
});
