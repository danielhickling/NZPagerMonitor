'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const M=require('../../backend/src/utils/rtlFmConfig');
const fixture=[
  {device:'3',serial:'fixture-1',freq:'157.925M',gain:'32.8'},
  {device:'1',serial:'fixture-2',freq:'157.950M',gain:'14.4'},
  {device:'2',serial:'fixture-3',freq:'157.975M',gain:'20.7'},
  {device:'0',serial:'fixture-4',freq:'157.850M',gain:'20.7'}
];
test('four VHF receivers keep exact gains, frequencies, 22050 Hz and stdout despite legacy bandwidth 0',()=>{
  for(const d of fixture){
    const result=M.validateRtlFm({...d,tunerBandwidth:'0',directSampling:'0',offsetTuning:'0',ppm:'0',squelch:'0'}, {RTL_FM_BIAS_T:'1'});
    assert.deepEqual(result.args,['-f',d.freq,'-M','fm','-s','22050','-g',d.gain,'-d',d.device,'-']);
  }
});
test('legacy bandwidth cannot enable power or create a positional filename',()=>{
  const legacy=M.validateRtlFm({tunerBandwidth:'12000'});
  assert.ok(legacy.warnings.some(w=>w.includes('bandwidth')));
  assert.ok(!legacy.args.includes('-T'));
  assert.throws(()=>M.validateRtlFm({tunerBandwidth:'12000'},{},{strict:true}),/bandwidth/);
  for(const biasT of [undefined,'0','1']){
    const {args}=M.validateRtlFm({biasT,tunerBandwidth:'0'});
    assert.equal(args.includes('-T'),biasT==='1');
    if(biasT==='1')assert.deepEqual(args.slice(-2),['-T','-']);
  }
  assert.ok(M.validateRtlFm(M.fromEnv({RTL_FM_BIAS_T:'1'})).args.includes('-T'));
});
test('supported flags, signed integer PPM and explicit auto gain',()=>{
  const {args}=M.validateRtlFm({gain:'auto',ppm:'-12',lowpass:'dc, edge',directSampling:'1',offsetTuning:'1'});
  assert.deepEqual(args,['-f','152.240M','-M','fm','-s','22050','-d','0','-p','-12','-E','dc','-E','edge','-E','direct','-E','offset','-']);
  assert.ok(M.validateRtlFm({gain:0}).args.includes('-g'));
  assert.ok(M.validateRtlFm({ppm:0,gain:0},{RTL_FM_PPM:'20',RTL_FM_GAIN:'32.8'}).args.includes('0'));
  assert.ok(!M.validateRtlFm({ppm:0},{RTL_FM_PPM:'20'}).args.includes('-p'));
});
test('reject unsupported flags, malformed values and invalid scanning; warnings are not automatic retunes',()=>{
  for(const cfg of [{ppm:'1.5'},{ppm:'-1001'},{gain:'-T'},{device:'-1'},{device:'1;ls'},{freq:'-T'},{freq:'157.9M:157.95M'},{freq:'157.9M:abc'},{sampleRate:'0'},{resampleRate:'-T'},{biasT:'2'},{directSampling:'2'},{offsetTuning:'abc'},{modulation:'bad'},{lowpass:'-T'},{squelch:'-1'}]){
    assert.throws(()=>M.validateRtlFm(cfg),e=>e.code==='SDR_CONFIG',JSON.stringify(cfg));
  }
  assert.ok(M.validateRtlFm({gain:'40',sampleRate:'24000',squelch:'5'}).warnings.length>=3);
  assert.ok(M.validateRtlFm({freq:'157.9M:157.95M',squelch:'5'}).args.includes('157.95M'));
});
test('serial identity resolves reordered indexes, refuses missing/duplicate hardware and mixed assignments',()=>{
  const attached=fixture.map((d,i)=>({serial:d.serial,index:i}));
  assert.deepEqual(M.planDongles(fixture,attached).map(r=>r.cfg.device),['0','1','2','3']);
  const missing=M.planDongles(fixture,attached.slice(1));
  assert.match(missing[0].error,/not detected/);assert.ok(missing.slice(1).every(r=>!r.error));
  assert.match(M.planDongles(fixture,[...attached,{serial:fixture[0].serial,index:4}])[0].error,/ambiguous/);
  assert.match(M.planDongles([fixture[0],{device:'0'}],attached)[1].error,/assigned/);
  assert.ok(M.planDongles([fixture[0],{device:'0'}],attached)[0].error===null);
  assert.equal(M.assignmentErrors([{device:'1'},{device:'01'}]).length,1);
  assert.equal(M.assignmentErrors([fixture[0],{...fixture[0],device:'1'}]).length,1);
});
test('standalone receiver ships identical validated argument builder',()=>{
  const root=path.resolve(__dirname,'../..');
  assert.equal(fs.readFileSync(path.join(root,'backend/src/utils/rtlFmConfig.js'),'utf8'),fs.readFileSync(path.join(root,'client/src/rtlFmConfig.js'),'utf8'));
});
