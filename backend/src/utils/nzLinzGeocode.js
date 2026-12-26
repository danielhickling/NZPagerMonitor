'use strict';
const path = require('node:path');
const { execFile } = require('node:child_process');
const root = path.resolve(__dirname, '../../data/linz');
const program = 'import sys,json; sys.path.insert(0,sys.argv[1]); from nz_linz import lookup; print(json.dumps(lookup(sys.argv[2],sys.stdin.read())))';
const unitProgram = 'import sys,json; sys.path.insert(0,sys.argv[1]); from nz_linz import lookup_pocsag_unit; print(json.dumps(lookup_pocsag_unit(sys.argv[2],sys.stdin.read())))';
const intersectionProgram = 'import sys,json; sys.path.insert(0,sys.argv[1]); from nz_road_intersections import lookup_candidates; print(json.dumps(lookup_candidates(sys.argv[2],json.load(sys.stdin))))';
const roadProgram = 'import sys,json; sys.path.insert(0,sys.argv[1]); from nz_fenz_geocode import street_reference; r=street_reference(sys.argv[2],[sys.stdin.read()]); print(json.dumps(dict(r,status="matched",address=r["display"]) if r else {"status":"not_found"}))';
let active = 0;
const pending = [];
function drain() {
  while (active < 2 && pending.length) {
    const { query, resolve, intersection, unit, road, detailed } = pending.shift();
    active++;
    const child = execFile('/usr/bin/python3', ['-c', intersection ? intersectionProgram : road ? roadProgram : unit ? unitProgram : program, root, path.join(root, intersection ? 'nz_road_sections.db' : 'nz_addresses.db')], {
      timeout: 5000, maxBuffer: 65536, killSignal: 'SIGKILL', encoding: 'utf8'
    }, (err, stdout) => {
      let result = null, status = 'unavailable';
      if (!err) {
        try {
          const r = JSON.parse(stdout);
          if (['not_found','ambiguous','unsupported_format'].includes(r.status)) status=r.status;
          if (r.status === 'matched' && Number.isFinite(r.lat) && Number.isFinite(r.lng) && Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180) {
            result = intersection
              ? {lat:r.lat, lng:r.lng, query:r.query, display:r.display, provider:r.provider === 'linz_road_intersection_suffix' || r.provider === 'linz_road_intersection_district' ? r.provider : 'linz_road_intersection'}
              : {lat:r.lat, lng:r.lng, query:r.address, display:r.address, provider:road ? 'linz_road_reference' : unit && r.provider === 'linz_unit_reference' ? r.provider : 'linz'};
            if(result)status='matched';
          }
        } catch (_) {}
      }
      active--;
      resolve(detailed ? {status,result} : result);
      drain();
    });
    child.stdin.on('error', () => {});
    child.stdin.end(query, 'utf8');
  }
}
function geocodeNZ(candidates, unit = false) {
  // Match the upstream NZ policy: consider the first ranked candidate only.
  const query = Array.isArray(candidates) ? candidates[0] : candidates;
  if (typeof query !== 'string' || !query.trim() || query.length > 512 || pending.length >= 64) return Promise.resolve(null);
  return new Promise(resolve => { pending.push({query, resolve, unit}); drain(); });
}
function geocodeNZIntersection(intersections) {
  if (!Array.isArray(intersections) || !intersections.length || intersections.length>6 || pending.length>=64) return Promise.resolve(null);
  return new Promise(resolve => {pending.push({query:JSON.stringify(intersections),intersection:true,resolve}); drain();});
}
function geocodeNZRoad(candidates) {
  const query = candidates?.[0];
  if (typeof query !== 'string' || !query.trim() || query.length>512 || pending.length>=64) return Promise.resolve(null);
  return new Promise(resolve=>{pending.push({query,road:true,resolve});drain();});
}
function geocodeNZStatus(query) {
  if(typeof query!=='string'||!query.trim()||query.length>512||pending.length>=64)
    return Promise.resolve({status:'unavailable',result:null});
  return new Promise(resolve=>{pending.push({query,resolve,detailed:true});drain();});
}
module.exports = { geocodeNZ, geocodeNZIntersection, geocodeNZRoad, geocodeNZStatus };
