'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const parser=require('../../backend/src/utils/nzPocsagIntersection');
const location=require('../../backend/src/utils/parseLocation');
const nz=require('../../backend/src/utils/nzLinzGeocode');
const prefix='EXAM1 RED 1 29B00POL MVA ; Flat/Unit: ';
const standard=prefix+'/ALPHA ST & BETA ST EXAMPLE CENTRAL';
const joined=prefix+'/ALPHA ST & BETA SCHRISTCHURCH CENTRAL';
test('normal ampersand and slash POCSAG intersection forms',()=>{
 const expected=[{roads:['ALPHA STREET','BETA STREET'],locality:'EXAMPLE CENTRAL'}];
 for (const txt of [standard,standard.replace(' & ','/'),standard.toLowerCase()]) {
   assert.deepEqual(parser.parsePocsagIntersections(txt),expected);
   const l=location.parseLocation(txt,'nz',null,'POCSAG1200');
   assert.deepEqual(l.candidates.alnzPocsagIntersections,expected);
   assert.equal(l.candidates[0],'ALPHA STREET / BETA STREET EXAMPLE CENTRAL, New Zealand');
   assert.equal(l.candidates.alnzFenzContext,undefined);
 }
});
test('repair only observed joined Christchurch Central suffix',()=>{
 const expected=[{roads:['ALPHA STREET','BETA STREET'],locality:'CHRISTCHURCH CENTRAL'}];
 for(const txt of [joined,joined.replace('SCHRISTCHURCH','STCHRISTCHURCH'),joined.replace('SCHRISTCHURCH','ST CHRISTCHURCH')]) {
   assert.deepEqual(parser.parsePocsagIntersections(txt),expected);
 }
 assert.ok(parser.parsePocsagIntersections(joined.replace('SCHRISTCHURCH','SOTHER')).every(c=>c.missingSuffix===true));
});
test('possible street/locality splits are sent for exact validation, not guessed',()=>{
 const c=parser.parsePocsagIntersections(prefix+'/ALPHA RD & BETA ST ST HELIERS');
 assert.deepEqual(c.map(x=>x.locality),['ST HELIERS','HELIERS']);
});
test('missing second road suffix is passed to LINZ as bounded stem candidates',()=>{
 const candidates=parser.parsePocsagIntersections(prefix+'/ALPHA HWY & BETA EXAMPLE CENTRAL');
 assert.deepEqual(candidates,[
   {roads:['ALPHA HIGHWAY','BETA'],locality:'EXAMPLE CENTRAL',missingSuffix:true},
   {roads:['ALPHA HIGHWAY','BETA EXAMPLE'],locality:'CENTRAL',missingSuffix:true}
 ]);
 assert.deepEqual(location.parseLocation(prefix+'/ALPHA HWY & BETA EXAMPLE CENTRAL','nz',null,'POCSAG1200').candidates.alnzPocsagIntersections,candidates);
});
test('reject incomplete, duplicate, corrupted and multiple street forms',()=>{
 for (const txt of [
   prefix+'/ALPHA ST & BETA ST',prefix+'/ALPHA ST & ALPHA STREET EXAMPLE CENTRAL',
   prefix+'/ALPHA ST & BETA ST & GAMMA ST EXAMPLE CENTRAL',
   prefix+'/ALPHA ST & BETA ST EXAMPLE CENTRAL <NUL>',
   prefix+'/ALPHA ST & BETA ST EXAMPLE CENTRAL\u0001',
   prefix+'/ALPHA ST & BETA ST EXAMPLE CENTRAL 123'
 ]) assert.deepEqual(parser.parsePocsagIntersections(txt),[],txt);
});
test('numbered and unit-address paths remain distinct from intersection metadata',()=>{
 for(const txt of [prefix+'/31 EXAMPLE AV SUBURB',prefix+'A /24 EXAMPLE RD SUBURB',prefix+'/3/63 EXAMPLE RD SUBURB']) {
   assert.equal(parser.parsePocsagIntersections(txt),null);
   assert.equal(location.parseLocation(txt,'nz',null,'POCSAG1200').candidates?.alnzPocsagIntersections,undefined);
 }
 assert.deepEqual(location.parseLocation(prefix+'/31 EXAMPLE AV SUBURB','nz',null,'POCSAG1200').candidates,['31 EXAMPLE AVENUE SUBURB, New Zealand']);
 for(const [country,protocol] of [['nz','FLEX'],['au','POCSAG1200'],['nz',null]]) {
   assert.equal(location.parseLocation(standard,country,null,protocol).candidates?.alnzPocsagIntersections,undefined);
 }
 for(const protocol of ['POCSAG','POCSAG512','POCSAG1200','POCSAG2400']) {
   assert.ok(location.parseLocation(standard,'nz',null,protocol).candidates.alnzPocsagIntersections);
 }
});
test('NZ geocoder delegates intersection directly to offline resolver',async()=>{
 const original=nz.geocodeNZIntersection;
 const loc=location.parseLocation(joined,'nz',null,'POCSAG1200');
 const expected=loc.candidates.alnzPocsagIntersections;
 try{
   nz.geocodeNZIntersection=async context=>{ assert.deepEqual(context,expected); return {provider:'linz_road_intersection',lat:-43,lng:172}; };
   assert.equal((await location.geocodeAddress(loc.candidates,'nz',joined)).provider,'linz_road_intersection');
   nz.geocodeNZIntersection=async()=>null;
   assert.equal(await location.geocodeAddress(loc.candidates,'nz',joined),null);
 }finally{nz.geocodeNZIntersection=original;}
});

test('unit parser is scoped to clean NZ POCSAG fields',()=>{
 for(const address of ['25 /1228 ALPHA ST EXAMPLE SUBURB','A /24 ALPHA ST EXAMPLE SUBURB','/3/63 ALPHA ST EXAMPLE SUBURB']){
  const text=prefix+address;
  const q=location.parseLocation(text,'nz',null,'POCSAG1200').candidates;
  assert.equal(q.alnzPocsagUnit,true);
  assert.equal(q.alnzPocsagIntersections,undefined);
  assert.ok(!location.parseLocation(text,'au',null,'POCSAG1200').candidates?.alnzPocsagUnit);
  assert.ok(!location.parseLocation(text,'nz',null,'FLEX').candidates?.alnzPocsagUnit);
 }
 for(const address of ['/31 ALPHA ST EXAMPLE SUBURB','A /24 ALPHA ST EXAMPLE SUBURB <NUL>','A/24-26 ALPHA ST EXAMPLE SUBURB','/3/63/6 ALPHA ST EXAMPLE SUBURB']){
  assert.ok(!location.parseLocation(prefix+address,'nz',null,'POCSAG1200').candidates?.alnzPocsagUnit);
 }
});

test('numbered state highways on either side of a NZ POCSAG junction',()=>{
 for (const [alias,canonical] of [
   ['SH 30','STATE HIGHWAY 30'],['SH30','STATE HIGHWAY 30'],
   ['STATE HIGHWAY 30','STATE HIGHWAY 30'],['sh 2a','STATE HIGHWAY 2A'],
   ['SH1B','STATE HIGHWAY 1B']
 ]) {
   for (const separator of [' & ','/']) {
     for (const roads of [['ALPHA ROAD',canonical],[canonical,'ALPHA ROAD']]) {
       const left=roads[0]===canonical ? alias : 'ALPHA RD';
       const right=roads[1]===canonical ? alias : 'ALPHA RD';
       const text=prefix+'/'+left+separator+right+' EXAMPLE SUBURB';
       const expected=[{roads,locality:'EXAMPLE SUBURB'}];
       assert.ok(parser.isIntersectionPage(text));
       assert.deepEqual(parser.parsePocsagIntersections(text),expected);
       assert.deepEqual(location.parseLocation(text,'nz',null,'POCSAG1200').candidates.alnzPocsagIntersections,expected);
       for (const [country,protocol] of [['nz','FLEX'],['au','POCSAG1200']]) {
         assert.equal(location.parseLocation(text,country,null,protocol).candidates?.alnzPocsagIntersections,undefined);
       }
     }
   }
 }
 assert.deepEqual(parser.parsePocsagIntersections(prefix+'/SH30 & SH 2A EXAMPLE SUBURB'),
   [{roads:['STATE HIGHWAY 30','STATE HIGHWAY 2A'],locality:'EXAMPLE SUBURB'}]);
});
test('highway junctions require distinct explicit routes and a locality',()=>{
 for (const address of [
   '/ALPHA RD & SH30','/ALPHA RD & STATE HIGHWAY 30',
   '/SH30 & STATE HIGHWAY 30 EXAMPLE SUBURB',
   '/ALPHA RD & SH 30AA EXAMPLE SUBURB',
   '/SH 0 & ALPHA RD EXAMPLE SUBURB',
   '/ALPHA RD & SH ABC EXAMPLE SUBURB',
   '/ALPHA RD & STATE HIGHWAY EXAMPLE SUBURB',
   '/STATE HIGHWAY & ALPHA RD EXAMPLE SUBURB',
   '/ALPHA RD & SH30 EXAMPLE SUBURB 123'
 ]) {
   assert.ok(parser.isIntersectionPage(prefix+address),address);
   assert.deepEqual(parser.parsePocsagIntersections(prefix+address),[],address);
 }
 for (const address of ['/31 STATE HIGHWAY 30 EXAMPLE SUBURB','A /24 SH 30 EXAMPLE SUBURB','/3/63 SH30 EXAMPLE SUBURB']) {
   assert.equal(parser.parsePocsagIntersections(prefix+address),null,address);
 }
});
