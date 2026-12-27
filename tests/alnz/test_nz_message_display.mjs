import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {detectDispatch, dispatchPrioritySpan, describeMpds, referenceIndex} from '../../frontend/src/utils/mpdsDisplay.mjs';
import {highlightMessageSegments} from '../../frontend/src/utils/messageHighlight.mjs';
import {parseStationCover,stationCoverText} from '../../frontend/src/utils/nzFenzStatus.mjs';

const require=createRequire(import.meta.url);
const {parseLocation}=require('../../backend/src/utils/parseLocation');
const page=(message,protocol='POCSAG1200')=>({protocol,message});
const addr=' ; Flat/Unit: /12 SAMPLE RD TESTVILLE';
const mk=(callsign,priority='RED 1',code='99D02',narrative='SAMPLE REPORT')=>page(callsign+' '+priority+' '+code+' '+narrative+addr);
const ref={enabled:true,kind:'community',version:'Fictional test reference',source:'Synthetic fixture',
  entries:[{code:'99D02',protocol_label:'Sample protocol',level_label:'Sample level',determinant_label:'Sample detail',suffix_label:''}]};
const index=referenceIndex(ref);

test('explicit letter-only FRU callsigns and numeric callsigns use identical MPDS matching',()=>{
  for(const callsign of ['SAMPLEFRU','TESTFRU','samplefru','P1SAMPLE','EXAM1']){
    const msg=mk(callsign);
    const d=detectDispatch(msg),description=describeMpds(msg,ref,index);
    assert.equal(d.code,'99D02');assert.equal(d.receivedPriority,'RED 1');
    assert.equal(description.entry.determinant_label,'Sample detail');
  }
  for(const callsign of ['SAMPLE','FRU','XFRU','SAMPLEFRUX','FRUSAMPLE']){
    assert.equal(detectDispatch(mk(callsign)),null,callsign);
  }
  const msg=mk('TESTFRU');
  assert.equal(detectDispatch({...msg,protocol:'FLEX'}),null);
  assert.equal(detectDispatch({...msg,multipart_status:'partial'}),null);
  assert.equal(detectDispatch({...msg,message:msg.message+'\u0001'}),null);
});
test('priority spans reflect original message text exactly, independent of imported reference',()=>{
  for(const [priority,code,expected] of [
    ['PURPLE','99E02','PURPLE'],['RED 1','99D04','RED 1'],['orange2','99B01','orange2'],
    ['ORANGE','20D01H','ORANGE'],['GREEN 2','99C01','GREEN 2'],['YELLOW','99D02','YELLOW'],
    ['BLUE','99D02','BLUE'],['WHITE','99D02','WHITE'],['GREY','99D02','GREY'],['GRAY','99D02','GRAY']
  ]){
    const msg=mk('TESTFRU',priority,code,'SAMPLE RED REPORT');
    const span=dispatchPrioritySpan(msg);
    assert.equal(msg.message.slice(span.start,span.end),expected);
    const parts=highlightMessageSegments(msg.message,[],span);
    assert.equal(parts.map(s=>s.text).join(''),msg.message);
    const highlights=parts.filter(s=>s.priority);
    assert.equal(highlights.length,1);assert.equal(highlights[0].text,expected);
    assert.ok(highlights[0].hl.color);assert.ok(highlights[0].hl.bg);
    assert.equal(describeMpds(msg,{enabled:false},null),null);
  }
  const joined=page('  TESTFRU ORANGE20D01H SAMPLE REPORT'+addr);
  for(const msg of [joined,page('TEST1 ORANGERESP4 SAMPLE REPORT'+addr)]){
    const span=dispatchPrioritySpan(msg);assert.equal(msg.message.slice(span.start,span.end),'ORANGE');
  }
  for(const msg of [page('TEST RED PAINT'),page('TESTFRU RED 1 BAD REPORT'+addr),page('TESTFRU RED 1 99D02 SAMPLE REPORT'+addr,'FLEX')]){
    assert.equal(dispatchPrioritySpan(msg),null);
    assert.equal(highlightMessageSegments(msg.message,[],null),null);
  }
});
test('automatic colour has precedence only on the priority; first custom rule and all text survive',()=>{
  const message=mk('TESTFRU','RED 1','99D02','SAMPLE RED REPORT').message;
  const priority=dispatchPrioritySpan(page(message));
  const rules=[{enabled:true,is_regex:true,pattern:'(RED)( 1)?|SAMPLE',color:'#112233',bg:'#ccddee'},{enabled:true,pattern:'REPORT',color:'#aabbcc'}];
  const parts=highlightMessageSegments(message,rules,priority);
  assert.equal(parts.map(s=>s.text).join(''),message);
  assert.equal(parts.filter(s=>s.priority).length,1);
  const pr=parts.find(s=>s.priority);
  assert.equal(pr.text,'RED 1');assert.notEqual(pr.hl.color,'#112233');
  assert.ok(parts.some(s=>s.text==='RED'&&!s.priority&&s.hl?.color==='#112233'));
  assert.ok(parts.some(s=>s.text==='SAMPLE'&&s.hl?.color==='#112233'));
  assert.ok(!parts.some(s=>s.hl?.color==='#aabbcc'));
  const literal=highlightMessageSegments('a+b (c) $5',[{enabled:true,pattern:'a+b (c) $5'}]);
  assert.equal(literal[0].text,'a+b (c) $5');assert.ok(literal[0].hl);
  const zero=highlightMessageSegments('abc',[{enabled:true,is_regex:true,pattern:'^'}]);
  assert.equal(zero,null);
});
test('priority foreground/background pairs remain readable independently of row or site theme',()=>{
  function luminance(hex){
    const linear=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
    return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
  }
  for(const priority of ['PURPLE','RED','ORANGE','GREEN','YELLOW','BLUE','WHITE','GREY','GRAY']){
    const message=mk('TESTFRU',priority).message;
    const p=highlightMessageSegments(message,[],dispatchPrioritySpan(page(message))).find(s=>s.priority);
    const a=luminance(p.hl.color),b=luminance(p.hl.bg);
    assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,priority);
  }
});
test('K25 station cover displays exact callsign and destination, never invents other meanings',()=>{
  for(const protocol of ['FLEX','FLEX_NEXT','POCSAG1200']){
    const m=page('EXAM561 K25 to SAMPLE TOWN',protocol),cover=parseStationCover(m);
    assert.deepEqual(cover,{code:'K25',callsign:'EXAM561',station:'SAMPLE TOWN'});
    assert.equal(stationCoverText(cover),'EXAM561 to cover SAMPLE TOWN station');
    const loc=parseLocation(m.message,'nz',null,protocol);
    assert.equal(loc.lat,null);assert.equal(loc.lng,null);assert.ok(!loc.candidates?.length);
  }
  assert.equal(stationCoverText(parseStationCover(page('EXAM561 K25 TO SAMPLE STATION','FLEX'))),'EXAM561 to cover SAMPLE STATION');
  for(const txt of ['EXAM561 K26 to SAMPLE','EXAM561 K25','EXAM561 K25 to','EXAM561 K25 to SAMPLE #F1234567','EXAM561 K25 to 123 SAMPLE ST','EXAM561 K25 to SAMPLE<NUL>','K25 to SAMPLE']){
    assert.equal(parseStationCover(page(txt,'FLEX')),null,txt);
  }
  assert.equal(parseStationCover({...page('EXAM561 K25 TO SAMPLE','FLEX'),multipart_status:'partial'}),null);
  assert.equal(parseStationCover(page('EXAM561 K25 TO SAMPLE','UNKNOWN')),null);
});
test('all three row renderings use automatic priority colour and collapsed layouts show K25',()=>{
  const ui=readFileSync(new URL('../../frontend/src/components/MessageRow.jsx',import.meta.url),'utf8');
  assert.equal([...ui.matchAll(/<HighlightedMsg text={msg\.message} rules={highlightRules} priority={priority}/g)].length,3);
  assert.equal([...ui.matchAll(/<StationCoverSummary cover={cover}/g)].length,2);
  assert.match(ui,/geocodeCountry==='nz'\?dispatchPrioritySpan\(msg\):null/);
});
