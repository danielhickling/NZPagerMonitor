'use strict';
const path = require('node:path');
const { execFile } = require('node:child_process');
const root = path.resolve(__dirname, '../../data/linz');
const program = 'import sys,json; sys.path.insert(0,sys.argv[1]); from nz_linz import lookup; print(json.dumps(lookup(sys.argv[2],sys.stdin.read())))';
let active = 0;
const pending = [];
function drain() {
  while (active < 2 && pending.length) {
    const { query, resolve } = pending.shift();
    active++;
    const child = execFile('/usr/bin/python3', ['-c', program, root, path.join(root,'nz_addresses.db')], {
      timeout: 5000, maxBuffer: 65536, killSignal: 'SIGKILL', encoding: 'utf8'
    }, (err, stdout) => {
      let result = null;
      if (!err) {
        try {
          const r = JSON.parse(stdout);
          if (r.status === 'matched' && Number.isFinite(r.lat) && Number.isFinite(r.lng) && Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180) {
            result = { lat:r.lat, lng:r.lng, query:r.address, display:r.address, provider:'linz' };
          }
        } catch (_) {}
      }
      active--;
      resolve(result);
      drain();
    });
    child.stdin.on('error', () => {});
    child.stdin.end(query, 'utf8');
  }
}
function geocodeNZ(candidates) {
  // Match the upstream NZ policy: consider the first ranked candidate only.
  const query = Array.isArray(candidates) ? candidates[0] : candidates;
  if (typeof query !== 'string' || !query.trim() || query.length > 512 || pending.length >= 64) return Promise.resolve(null);
  return new Promise(resolve => { pending.push({query, resolve}); drain(); });
}
module.exports = { geocodeNZ };
