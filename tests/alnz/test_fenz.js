'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const f=require('../../backend/src/utils/nzFenzGeocode');
const p=require('../../backend/src/utils/parseLocation');
test('FENZ unit address plus metadata',()=>{
 const c=f.parseFenz('(PAPA387) SPRNKLR (Alarm Type MANUAL/SMO) (Box -C33-9024) EXAMPLE SCHOOL 3\\63 EXAMPLE RD SUBURB AUCKLAND. (XStr FIRST RD/SECOND ST) (x-400000000 y-200000000) #F1234567');
 assert.equal(c.addresses[0],'3/63 EXAMPLE RD SUBURB AUCKLAND'); assert.deepEqual(c.crosses,['FIRST RD','SECOND ST']);
 assert.deepEqual(c.xy,[-400000000,-200000000]); assert.equal(c.incident,'#F1234567');
});
test('notification and ranges',()=>{
 const c=f.parseFenz('ON CALL DISTRICT EXAMPLE NOTIFICATION: FIREALM. EXAMPLE SCHOOL. 6 - 18 EXAMPLE ST SUBURB AUCKLAND. #F1234567');
 assert.equal(c.addresses[0],'6-18 EXAMPLE ST SUBURB AUCKLAND');
});
test('unknown numbers and highways',()=>{
 const c=f.parseFenz('(EXAM123) MVC UNKN9954 SH 20 SUBURB AUCKLAND. (XStr FIRST RD/SECOND ST) #F1234567');
 assert.deepEqual(c.addresses,[]); assert.equal(c.roads[0],'STATE HIGHWAY 20 SUBURB AUCKLAND');
});
test('unverified continuation withheld',()=>{
 const c=f.parseFenz('(x-390000000 y-227000000) #F1234567(Part 2 of 2)');
 assert.deepEqual(c.addresses,[]); assert.equal(c.xy,null);
});
test('scope and metadata',()=>{
 const message='(EXAM123) MED 42 EXAMPLE RD SUBURB AUCKLAND. (XStr FIRST RD/SECOND RD)';
 let c=p.parseLocation(message,'nz',null,'FLEX');
 assert.equal(c.candidates[0],'42 EXAMPLE RD SUBURB AUCKLAND, New Zealand'); assert.ok(c.candidates.alnzFenzContext);
 c=p.parseLocation(message,'nz',null,'POCSAG1200'); assert.equal(c.candidates?.alnzFenzContext,undefined);
 c=p.parseLocation('EXAM1 RED 1 ; Flat/Unit: /31 EXAMPLE AV SUBURB','nz',null,'POCSAG1200'); assert.deepEqual(c.candidates,['31 EXAMPLE AVENUE SUBURB, New Zealand']);
 assert.equal(f.parseFenz('This is a test periodic page. 55 19:47'),null);
});
test('no house number fabricated from incident id',()=>{
 const c=f.parseFenz('(EXAM123) VEG EXAMPLE RD SUBURB AUCKLAND. #F1234567');
 assert.deepEqual(c.addresses,[]); assert.deepEqual(c.roads,['EXAMPLE RD SUBURB AUCKLAND']);
});

const synthetic = '(EXAM123) MIN EXAMPLE SUBURB EXAMPLE CITY. (XStr FIRST RD/SECOND ST) .SMOKE. (x-400000000 y-200000000) #F1234567';
test('locality-only message gets two cross streets and a display candidate',()=>{
 const c=f.parseFenz(synthetic);
 assert.deepEqual(c.intersection,{roads:['FIRST RD','SECOND ST'],locality:'EXAMPLE SUBURB EXAMPLE CITY'});
 assert.deepEqual(c.addresses,[]); assert.deepEqual(c.roads,[]);
 const l=p.parseLocation(synthetic,'nz',null,'FLEX');
 assert.equal(l.candidates[0],'FIRST RD / SECOND ST EXAMPLE SUBURB EXAMPLE CITY, New Zealand');
 assert.deepEqual(l.candidates.alnzFenzContext.intersection,c.intersection);
});
test('cross-street fallback refuses incomplete or corrupt messages',()=>{
 for (const msg of [
   synthetic.replace('FIRST RD/SECOND ST','FIRST RD/'),
   synthetic.replace('FIRST RD/SECOND ST','FIRST RD/FIRST RD'),
   synthetic.replace('FIRST RD/SECOND ST','FIRST RD//SECOND ST'),
   synthetic.replace('FIRST RD/SECOND ST','UNKNOWN/SECOND ST'),
   synthetic.replace('#F1234567',''),
   synthetic+' (Part 1 of 2)',
   synthetic.replace('MIN','EXERCISE'),
   synthetic.replace('SMOKE','SMO\u0001KE'),
   synthetic+' (x-400100000 y-200100000)',
   synthetic.replace('EXAMPLE SUBURB EXAMPLE CITY','42 EXAMPLE RD EXAMPLE SUBURB EXAMPLE CITY'),
   synthetic.replace('EXAMPLE SUBURB EXAMPLE CITY','EXAMPLE RD EXAMPLE SUBURB EXAMPLE CITY'),
 ]) assert.equal(f.parseFenz(msg).intersection,undefined,msg);
 const previous=process.env.ALNZ_FENZ_XY;
 try {
  process.env.ALNZ_FENZ_XY='false';
  assert.ok(f.parseFenz(synthetic).intersection);
  assert.equal(f.parseFenz(synthetic).xy,null);
 } finally {
  if (previous===undefined) delete process.env.ALNZ_FENZ_XY;
  else process.env.ALNZ_FENZ_XY=previous;
 }
});
test('FENZ intersection remains scoped to NZ FLEX',()=>{
 for (const [country,protocol] of [['nz','POCSAG1200'],['au','FLEX'],['nz',null]]) {
   const r=p.parseLocation(synthetic,country,null,protocol);
   assert.equal(r.candidates?.alnzFenzContext,undefined);
 }
});

test('locality and cross streets resolve with no XY',()=>{
 const message=synthetic.replace(' (x-400000000 y-200000000)','');
 const c=f.parseFenz(message);
 assert.ok(c.intersection);
 assert.equal(c.xy,null);
 assert.ok(p.parseLocation(message,'nz',null,'FLEX').candidates.alnzFenzContext.intersection);
 assert.equal(f.parseFenz(message.replace(' .SMOKE.',' .SMOKE. (x-123 y-456)')).intersection,undefined);
});

test('FENZ Glade road type is accepted and expanded for intersection lookup',()=>{
 const text='(EXAM123, EXAM456) MVCRESC EXAMPLE SUBURB EXAMPLE CITY. (XStr FIRST RD/SECOND GLD) .TEST. #F1234567';
 for (const suffix of ['GLD','GLADE','gld','glade']) {
  const msg=text.replace('SECOND GLD','SECOND '+suffix);
  const context=f.parseFenz(msg);
  assert.equal(context.type,'MVCRESC');
  assert.equal(context.xy,null);
  assert.deepEqual(context.intersection.roads.map(r=>r.toUpperCase()),['FIRST RD','SECOND GLADE']);
  const location=p.parseLocation(msg,'nz',null,'FLEX');
  assert.equal(location.candidates[0].toUpperCase(),'FIRST RD / SECOND GLADE EXAMPLE SUBURB EXAMPLE CITY, NEW ZEALAND');
  assert.ok(location.candidates.alnzFenzContext.intersection);
  for (const [country,protocol] of [['nz','POCSAG1200'],['au','FLEX'],['nz',null]]) {
   assert.equal(p.parseLocation(msg,country,null,protocol).candidates?.alnzFenzContext,undefined);
  }
 }
 // Different representations of the same road are not an intersection.
 assert.equal(f.parseFenz(text.replace('FIRST RD/SECOND GLD','SECOND GLD/SECOND GLADE')).intersection,undefined);
 // An unrecognised suffix remains ineligible.
 assert.equal(f.parseFenz(text.replace('SECOND GLD','SECOND XYZ')).intersection,undefined);
});

test('FENZ numbered Glade addresses normalize without using intersection fallback',()=>{
 const text='(EXAM123) MIN 42 SECOND GLD EXAMPLE SUBURB EXAMPLE CITY. (XStr FIRST RD/THIRD ST) .TEST. #F1234567';
 const location=p.parseLocation(text,'nz',null,'FLEX');
 assert.equal(location.candidates[0],'42 SECOND GLADE EXAMPLE SUBURB EXAMPLE CITY, New Zealand');
 assert.equal(location.candidates.alnzFenzContext.intersection,undefined);
 assert.equal(p.parseLocation(text,'nz',null,'POCSAG1200').candidates?.alnzFenzContext,undefined);
});

test('road reference flag is limited to clean FENZ street-only messages',()=>{
 const message='(EXAM123) MIN EXAMPLE RD EXAMPLE SUBURB EXAMPLE CITY. #F1234567';
 assert.equal(f.parseFenz(message).allowRoadReference,true);
 assert.deepEqual(f.parseFenz(message).addresses,[]);
 for (const msg of [
  message.replace('EXAMPLE RD','42 EXAMPLE RD'),
  message.replace('MIN','EXERCISE'),
  message.replace('EXAMPLE RD','SH 20'),
  message+' (Part 1 of 2)',
  message+' (x-400000000 y-200000000)',
  message+' (x-123 y-456)',
  message+' <DEL>',
  message+' \u0001',
 ]) assert.equal(f.parseFenz(msg).allowRoadReference,undefined,msg);
 const previous=process.env.ALNZ_FENZ_ROAD_REFERENCE;
 try {
  process.env.ALNZ_FENZ_ROAD_REFERENCE='false';
  assert.equal(f.parseFenz(message).allowRoadReference,undefined);
 } finally {
  if(previous===undefined)delete process.env.ALNZ_FENZ_ROAD_REFERENCE;
  else process.env.ALNZ_FENZ_ROAD_REFERENCE=previous;
 }
 assert.equal(p.parseLocation(message,'nz',null,'POCSAG1200').candidates?.alnzFenzContext,undefined);
 assert.equal(p.parseLocation(message,'nz',null,'FLEX').candidates.alnzFenzContext.allowRoadReference,true);
});

test('FENZ Line street names are recognised with or without a house number',()=>{
 const roadOnly='(EXAM123) VEG EXAMPLE LINE TEST SUBURB TEST CITY. (XStr FIRST LINE/SECOND LINE) .TEST. #F4>12345';
 const c=f.parseFenz(roadOnly);
 assert.equal(c.incident,null); // damaged incident reference is not silently repaired
 assert.deepEqual(c.roads,['EXAMPLE LINE TEST SUBURB TEST CITY']);
 assert.equal(c.allowRoadReference,true);
 assert.equal(c.intersection,undefined); // cross streets bound the named road
 const numbered=f.parseFenz(roadOnly.replace('VEG EXAMPLE','VEG 42 EXAMPLE'));
 assert.deepEqual(numbered.addresses,['42 EXAMPLE LINE TEST SUBURB TEST CITY']);
 assert.equal(numbered.allowRoadReference,undefined);
 const intersection=f.parseFenz(roadOnly.replace('EXAMPLE LINE TEST SUBURB','TEST SUBURB').replace('#F4>12345','#F1234567'));
 assert.deepEqual(intersection.intersection.roads,['FIRST LINE','SECOND LINE']);
 assert.equal(p.parseLocation(roadOnly,'nz',null,'POCSAG1200').candidates?.alnzFenzContext,undefined);
 assert.equal(p.parseLocation(roadOnly,'nz',null,'FLEX').candidates.alnzFenzContext.allowRoadReference,true);
});

test('FENZ dispatch without appliance prefix requires a clean event and single incident ID',()=>{
 const message='FIREALM EXAMPLE HALL 42 ALPHA-BETA RD EXAMPLE SUBURB EXAMPLE DISTRICT. (XStr FIRST RD/SECOND RD) .TEST. #F1234567 EXAMPLECOM';
 const context=f.parseFenz(message);
 assert.equal(context.type,'FIREALM');
 assert.deepEqual(context.addresses,['42 ALPHA-BETA RD EXAMPLE SUBURB EXAMPLE DISTRICT']);
 assert.equal(context.incident,'#F1234567');
 assert.equal(context.intersection,undefined);
 const loc=p.parseLocation(message,'nz',null,'FLEX');
 assert.deepEqual(loc.candidates,['42 ALPHA-BETA RD EXAMPLE SUBURB EXAMPLE DISTRICT, New Zealand']);
 assert.deepEqual(loc.candidates.alnzFenzContext,context);
 for(const [country,protocol] of [['nz','POCSAG1200'],['au','FLEX'],['nz',null]])
   assert.equal(p.parseLocation(message,country,null,protocol).candidates?.alnzFenzContext,undefined);
 for(const bad of [message.replace('#F1234567',''),message.replace('#F1234567','#F12345678'),
    message+' #F7654321',message.replace('FIREALM','FIRETEST'),message.replace('FIREALM','UNRELATED'),
    message+' <NUL>',message+'\u0001',message+' (Part 1 of 2)']){
   const ctx=f.parseFenz(bad);
   assert.ok(!ctx||(!ctx.addresses.length&&!ctx.roads.length&&!ctx.intersection),bad);
 }
 // An explicit locality-only incident retains the same two-road validation.
 const junction=f.parseFenz(message.replace('EXAMPLE HALL 42 ALPHA-BETA RD ',''));
 assert.deepEqual(junction.intersection,{roads:['FIRST RD','SECOND RD'],locality:'EXAMPLE SUBURB EXAMPLE DISTRICT'});
});

test('FENZ compound unit before a Central-qualified road preserves all address tokens',()=>{
 const message='(EXAM123) STRU 31\\29 SAMPLE ST CENTRAL EXAMPLE SUBURB EXAMPLE CITY. (XStr FIRST ST/) .TEST. #F1234567';
 const c=f.parseFenz(message);
 assert.deepEqual(c.addresses,['31/29 SAMPLE ST CENTRAL EXAMPLE SUBURB EXAMPLE CITY']);
 assert.deepEqual(c.crosses,['FIRST ST']);
 assert.equal(c.intersection,undefined);
 const loc=p.parseLocation(message,'nz',null,'FLEX');
 assert.equal(loc.candidates[0],'31/29 SAMPLE ST CENTRAL EXAMPLE SUBURB EXAMPLE CITY, New Zealand');
});
