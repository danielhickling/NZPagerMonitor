'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'../..');
const site=fs.readFileSync(path.join(root,'frontend/src/components/admin/SiteSettings.jsx'),'utf8');
const formatter=fs.readFileSync(path.join(root,'backend/src/utils/time.js'),'utf8');

test('New Zealand locale and daylight-saving-aware timezone are selectable',()=>{
  assert.match(site,/value:\s*'Pacific\/Auckland',\s*label:\s*'New Zealand — Auckland \(NZST\/NZDT\)'/);
  assert.match(site,/value:\s*'en-NZ',\s*label:\s*'en-NZ — English \(New Zealand\)'/);
  assert.match(site,/timeZone:\s*timezone\s*\|\|\s*undefined/);
  assert.match(site,/timeZoneName:'short'/);
});

function makeFormatter(timezone){
  const module={exports:{}};
  vm.runInNewContext(formatter,{module,require(name){
    assert.equal(name,'../services/database');
    return {getSetting:()=>({timezone})};
  }});
  return module.exports.formatTs;
}

test('existing notification formatter observes NZDT in summer and NZST in winter',()=>{
  const format=makeFormatter('Pacific/Auckland');
  assert.equal(format('2026-12-29T00:00:00.000Z'),'29.12.2026 13:00:00');
  assert.equal(format('2026-07-01T00:00:00.000Z'),'01.07.2026 12:00:00');
  assert.equal(format('2026-12-29T12:00:00.000Z'),'30.12.2026 01:00:00');
});

test('Pacific/Auckland handles the 2026 daylight saving transitions without changing UTC data',()=>{
  const format=makeFormatter('Pacific/Auckland');
  assert.equal(format('2026-04-04T13:59:59Z'),'05.04.2026 02:59:59');
  assert.equal(format('2026-04-04T14:00:00Z'),'05.04.2026 02:00:00');
  assert.equal(format('2026-09-26T13:59:59Z'),'27.09.2026 01:59:59');
  assert.equal(format('2026-09-26T14:00:00Z'),'27.09.2026 03:00:00');
  assert.equal(makeFormatter('UTC')('2026-12-29T00:00:00Z'),'29.12.2026 00:00:00');
});
