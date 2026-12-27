'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {addressField,validateCandidate,availableModels,requestJson,infer,createEngine,DEFAULT,BASE}=require('../../backend/src/services/nzLocalAI');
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
