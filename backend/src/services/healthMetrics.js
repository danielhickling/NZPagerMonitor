'use strict';
// Aggregate-only in-process counters; no message text, address, capcode, credentials or coordinates.
const WINDOW=15*60*1000;
function createMetrics(now=Date.now){
  const since=now();
  const geocoding={resolved:0,approximate:0,unresolved:0,errors:0};
  const restarts=new Map();
  function recordGeocode(result,failed=false){
    if(failed)geocoding.errors++;
    else if(!result||!Number.isFinite(result.lat)||!Number.isFinite(result.lng))geocoding.unresolved++;
    else if(result.approximate||result.location_approximate||['linz_road_reference','linz_unit_reference'].includes(result.provider))geocoding.approximate++;
    else geocoding.resolved++;
  }
  function recordRestart(source){
    if(typeof source!=='string'||!source||source.length>128)return;
    const current=now(), prior=restarts.get(source)||{total:0,times:[]};
    prior.total++;prior.times=prior.times.filter(t=>current-t<WINDOW).slice(-999);prior.times.push(current);
    if(!restarts.has(source)&&restarts.size>=128)restarts.delete(restarts.keys().next().value);
    restarts.set(source,prior);
  }
  function snapshot(){
    const current=now();
    return {since:new Date(since).toISOString(),windowMinutes:15,geocoding:{...geocoding},
      restarts:[...restarts].map(([source_id,r])=>({source_id,total:r.total,recent:r.times.filter(t=>current-t<WINDOW).length}))};
  }
  return {recordGeocode,recordRestart,snapshot};
}
module.exports={createMetrics,...createMetrics()};
