'use strict';
const {parseFlexNext}=require('../../backend/src/utils/flexNextParser');
const assert=require('node:assert/strict');
const base='FLEX_NEXT|1600/2|04.001.A|0000123456|SS|';
let x=parseFlexNext(base+'5|ALN|3.0.K|(EXAM123) STRU 42 EXAMPLE RD EXAMPLE CITY. (XStr FIRST ST/SECOND RD) #F1234567 | DETAILS');
assert.equal(x.capcode,'0000123456');
assert.equal(x.protocol,'FLEX');assert.equal(x.funcbits,3);
assert.equal(x.fragment,'3.0.K');assert.match(x.message,/^\(EXAM123\)/);assert.ok(x.message.endsWith('| DETAILS'));
x=parseFlexNext(base+'7|NUM|012345');assert.equal(x.message,'012345');assert.equal(x.funcbits,1);
x=parseFlexNext(base+'2|TON|');assert.equal(x.message,'');assert.equal(x.funcbits,0);
x=parseFlexNext(base+'5|ALN|1.1.F|partial');assert.equal(x.message,'partial');assert.equal(x.fragment,'1.1.F');
x=parseFlexNext('FLEX_NEXT|1600/2|04.001.A|0002029568|SG|5|ALN|3.0.K|0000123456|0001234567|group text | details');
assert.equal(x.capcode,'0002029568');assert.deepEqual(x.memberCodes,['0000123456','0001234567']);assert.equal(x.message,'group text | details');
assert.equal(parseFlexNext(base+'5|ALN|missing fragment header'),null);
assert.equal(parseFlexNext('FLEX|2026-12-17 12:00:00|1600/2/K/A|04.001|0001234|ALN|test'),null);
assert.equal(parseFlexNext('POCSAG1200: Address: 12345 Function: 3 Alpha: test'),null);
// Timestamped 1.6.1 format. Constructed synthetic lines based on the upstream
// 9-field output contract, not real paging traffic.
const modern='FLEX_NEXT|2026-01-01 12:00:00+13:00|1600/2|04.001.A|0000123456|S|';
const complete='K.0/3.N12.R0.K+.SIG+';
const modernRaw=modern+'ALN|'+complete+'|SYNTHETIC TEST | extra detail';
x=parseFlexNext(modernRaw);
assert.equal(x.capcode,'0000123456');assert.equal(x.protocol,'FLEX');
assert.equal(x.message,'SYNTHETIC TEST | extra detail');assert.equal(x.funcbits,3);
assert.equal(x.mode,'1600/2');assert.equal(x.format,'timestamped');assert.equal(x.linkIncomplete,false);
assert.equal(x.frame,'04.001.A');assert.equal(x.timestamp,'2026-01-01 12:00:00+13:00');
for (const kind of ['NUM','SNUM','NNUM']) {
  x=parseFlexNext(modern+kind+'|K.0/3.N1.R0.K+.DUP+|012345');
  assert.equal(x.message,'012345');assert.equal(x.funcbits,1);assert.equal(x.type,'NUM');
}
x=parseFlexNext(modern+'SMSG|K.NUM|12345');assert.equal(x.funcbits,1);
x=parseFlexNext(modern+'SMSG|K.TON|');assert.equal(x.funcbits,0);
x=parseFlexNext('FLEX_NEXT|2026-01-01 12:00:00+13:00|3200/4|04.001.B|0002029568 0000123456 0001234567|T|ALN|K.0/3.N7.R0.K+.SIG+.G0|GROUP | TEXT');
assert.equal(x.capcode,'0002029568');assert.deepEqual(x.memberCodes,['0000123456','0001234567']);assert.equal(x.message,'GROUP | TEXT');
for (const flags of ['PARTIAL.N5.K+','F.1/2.N5.K+','C.0/1.N5.K+','?.0/3.N5.K-']) {
  assert.equal(parseFlexNext(modern+'ALN|'+flags+'|PARTIAL FIXTURE').linkIncomplete,true);
}
assert.equal(parseFlexNext(modern+'ALN|C.1/0.N5.R0.K+.SIG+|COMPLETE FIXTURE').linkIncomplete,false);
assert.equal(parseFlexNext(modern+'ALN|C.1/0.N5.R0.K+.SIG+|TEST <...> FIXTURE').linkIncomplete,true);
for(const invalid of [
  modern+'ALN|not a header|sample',
  modern+'ALN||sample',
  modern+'FLEXTIME|D+.T+|sample',
  modern+'INS|K.GRP|sample',
  modern+'SEC:ALN|'+complete+'|sample',
  modern+'SMSG|K.NID|sample',
  modern.replace('|S|','|N|')+'ALN|'+complete+'|sample',
  modern.replace('0000123456','0000000000')+'ALN|'+complete+'|sample',
  modern.replace('0000123456','0000123456 0000123457')+'ALN|'+complete+'|sample',
]) assert.equal(parseFlexNext(invalid),null,invalid);
console.log('Synthetic parser tests passed.');
// Exercise the actual patched parseLine with original regexes, normalization stubs.
const fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(require('node:path').join(__dirname,'../../backend/src/services/sdr.js'),'utf8');
const regexBlock=src.slice(src.indexOf('const EOT_RE'),src.indexOf('// ── Build CLI args'));
const parserBlock=src.slice(src.indexOf('function cleanMessage(raw)'),src.indexOf('// Alias so the multi-dongle spawner'));
const context={normCapcode:s=>String(Number(s)),getMessageNormalizations:()=>[],
 require:n=>{assert.equal(n,'../utils/flexNextParser');return {parseFlexNext};}};
vm.runInNewContext(regexBlock+'\n'+parserBlock+'\nthis.parse=parseLine;',context);
let raw=base+'5|ALN|3.0.K|TEST MESSAGE';
let result=context.parse(raw);
assert.equal(result.protocol,'FLEX');assert.equal(result.capcode,'123456');assert.equal(result.message,'TEST MESSAGE');assert.equal(result.raw,raw);
result=context.parse('FLEX|2026-12-17 12:00:00|1600/2/K/A|04.001|0001234|ALN|test');
assert.equal(result.protocol,'FLEX');assert.equal(result.message,'test');
result=context.parse('POCSAG1200: Address: 12345 Function: 3 Alpha: test');
assert.equal(result.protocol,'POCSAG1200');assert.equal(result.message,'test');
assert.ok(src.includes("function handleLine(line, sourceId = 'sdr', receiver = {}) {\n  let parsed = parseLine(line);"));
result=context.parse(modernRaw);
assert.equal(result.protocol,'FLEX');assert.equal(result.capcode,'123456');
assert.equal(result.message,'SYNTHETIC TEST | extra detail');assert.equal(result.raw,modernRaw);
assert.equal(result.linkIncomplete,undefined);
result=context.parse(modern+'ALN|PARTIAL.N5.K+|PARTIAL FIXTURE');
assert.equal(result.linkIncomplete,true);assert.equal(result.multipart_status,'partial');
assert.equal(context.parse(modern+'INS|K.GRP|sample'),null);
console.log('Native parseLine compatibility tests passed.');
