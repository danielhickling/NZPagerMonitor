import assert from 'node:assert/strict';
import { matchesProtocol, visibleLocations, mergeLocations, incidentKey, hasCoordinates, isServerIntersection, isServerUnitAddress, approximateLocationLabel } from '../../frontend/src/utils/alnzDisplay.mjs';
const now = Date.parse('2026-12-15T00:00:00Z');
const msg = (id, minutes, capcode, protocol='FLEX', extra={}) => ({id,timestamp:new Date(now-minutes*60000).toISOString(),capcode,protocol,lat:-36.8,lng:174.7,message:'Synthetic test',...extra});
const opts={now,siteDays:30,age:'120',mode:'capcode'};
const ids = rows => rows.map(r=>r.id);
const cases = [
 ['FLEX including FLEX_NEXT',()=>{assert(matchesProtocol({protocol:'FLEX'},'flex'));assert(matchesProtocol({protocol:'FLEX_NEXT'},'flex'));assert(!matchesProtocol({protocol:'POCSAG',baud:1200},'flex'));}],
 ['POCSAG baud variants',()=>{assert(matchesProtocol({protocol:'POCSAG',baud:1200},'1200'));assert(matchesProtocol({protocol:'POCSAG512'},'512'));assert(matchesProtocol({protocol:'POCSAG 2400'},'pocsag'));assert(!matchesProtocol({protocol:'POCSAG512'},'1200'));}],
 ['Unknown protocol only shown in All',()=>{assert(matchesProtocol({},'all'));assert(!matchesProtocol({},'flex'));}],
 ['Same RIC across dongles, padded values and late arrival',()=>{assert.deepEqual(ids(visibleLocations([msg(3,1,'000123','FLEX',{client_id:'RX1'}),msg(4,5,'123','FLEX',{client_id:'RX2'})],opts)),[3]);}],
 ['Different protocol address spaces remain separate',()=>assert.deepEqual(ids(visibleLocations([msg(1,2,'123'),msg(2,1,'123','POCSAG1200')],opts)),[2,1])],
 ['Expiry, site ceiling and exact boundary',()=>{const a=[msg(1,120,'1'),msg(2,121,'2'),msg(3,20,'3')];assert.deepEqual(ids(visibleLocations(a,opts)),[3,1]);assert.deepEqual(ids(visibleLocations(a,{...opts,siteDays:1/24})),[3]);assert.deepEqual(ids(visibleLocations(a,{...opts,now:now+30000})),[3]);}],
 ['Incident grouping across RICs, missing reference stays independent',()=>{const a=[msg(1,10,'1','FLEX',{message:'TEST #F1234567'}),msg(2,5,'2','FLEX',{message:'TEST #f1234567i&P'}),msg(3,1,'3'),msg(4,2,'4')];assert.deepEqual(ids(visibleLocations(a,{...opts,mode:'incident'})),[3,4,2]);assert.equal(incidentKey(a[1]),'incident:F1234567');}],
 ['All markers restores hidden records, no input mutation',()=>{const a=[msg(1,3,'1'),msg(2,2,'1')];const copy=JSON.stringify(a);assert.deepEqual(ids(visibleLocations(a,opts)),[2]);assert.deepEqual(ids(visibleLocations(a,{...opts,mode:'all'})),[2,1]);assert.equal(JSON.stringify(a),copy);}],
 ['Historical range bypasses rolling expiry',()=>{const m={...msg(1,0,'1'),timestamp:new Date(2026,11,12,12).toISOString()};assert.deepEqual(ids(visibleLocations([m],{...opts,dateFrom:'2026-12-12',dateTo:'2026-12-12'})),[1]);}],
 ['Missing coordinates do not replace last geocoded location',()=>assert.deepEqual(ids(visibleLocations([msg(1,4,'1'),msg(2,1,'1','FLEX',{lat:null})],opts)),[1])],
 ['Merge deduplication and coordinate update',()=>{const a=[msg(1,2,'1')];assert.equal(mergeLocations(a,[{...a[0]}]),a);const b=mergeLocations(a,[{...a[0],lat:'-36.9'}]);assert.equal(b.length,1);assert.equal(b[0].lat,-36.9);assert.equal(a[0].lat,-36.8);}],
 ['Missing capcodes remain independent; valid zero coordinates accepted',()=>{assert(hasCoordinates({lat:0,lng:0}));assert.deepEqual(ids(visibleLocations([msg(1,2,''),msg(2,1,'')],opts)),[2,1]);}],
 ['NZ POCSAG junctions stay server side, but unit and numbered addresses are not junctions',()=>{
  const message='EXAM1 RED 1 ; Flat/Unit: /ALPHA ST & BETA ST EXAMPLE CITY';
  const m={message,protocol:'POCSAG1200'};
  assert(isServerIntersection(m,'nz'));
  assert(isServerIntersection({...m,message:message.replace(' & ','/')},'nz'));
  for (const address of [
    '/SH30 & ALPHA RD EXAMPLE CITY','/ALPHA RD & SH 30 EXAMPLE CITY',
    '/STATE HIGHWAY 30/ALPHA RD EXAMPLE CITY','/SH 2A & SH1B EXAMPLE CITY',
    '/SH 30AA & ALPHA RD EXAMPLE CITY'
  ]) {
    assert(isServerIntersection({...m,message:'EXAM1 RED 1 ; Flat/Unit: '+address},'nz'));
  }
  assert(!isServerIntersection(m,'au'));
  assert(!isServerIntersection({...m,protocol:'FLEX'},'nz'));
  for(const address of ['/31 EXAMPLE AV SUBURB','A /24 EXAMPLE RD SUBURB','/3/63 EXAMPLE RD SUBURB','/31 SH 30 EXAMPLE CITY','A /24 STATE HIGHWAY 30 EXAMPLE CITY']) {
    assert(!isServerIntersection({...m,message:'EXAM1 RED 1 ; Flat/Unit: '+address},'nz'));
  }
 }],
 ['NZ unit lookups stay on server; property references are distinct from street references',()=>{
  const m={protocol:'POCSAG1200',message:'TEST ; Flat/Unit:25 /1228 ALPHA RD EXAMPLE SUBURB'};
  assert(isServerUnitAddress(m,'nz'));
  assert(isServerUnitAddress({...m,message:'TEST ; Flat/Unit: /3/63 ALPHA RD EXAMPLE SUBURB'},'nz'));
  assert(!isServerUnitAddress({...m,message:'TEST ; Flat/Unit: /31 ALPHA RD EXAMPLE SUBURB'},'nz'));
  assert(!isServerUnitAddress(m,'au'));
  assert(!isServerUnitAddress({...m,protocol:'FLEX'},'nz'));
  assert.equal(approximateLocationLabel(m),'Approximate property location');
  assert.equal(approximateLocationLabel({...m,location_approximate:2}),'AI-assisted LINZ match — verify location');
  assert.equal(approximateLocationLabel({...m,protocol:'FLEX'}),'Approximate street reference');
 }],
 ['Precise pin wins over newer approximation for the same incident',()=>{
   const a=msg(1,10,'1','FLEX',{message:'TEST #F1234567',location_approximate:0});
   const b=msg(2,1,'1','FLEX',{message:'TEST #F1234567',location_approximate:1});
   assert.deepEqual(ids(visibleLocations([a,b],{...opts,mode:'incident'})),[1]);
   assert.deepEqual(ids(visibleLocations([b],{...opts,mode:'incident'})),[2]);
   assert.deepEqual(ids(visibleLocations([a,b],{...opts,mode:'all'})),[2,1]);
 }],
];
for(const [name,run] of cases){run();console.log('PASS:',name);}
console.log(`${cases.length} synthetic checks passed.`);
