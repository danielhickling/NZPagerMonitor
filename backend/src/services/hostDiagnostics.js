'use strict';
const os = require('os');
const fs = require('fs/promises');
const {execFile} = require('child_process');
const {promisify} = require('util');
const run = promisify(execFile);

function parseThrottled(output) {
  const match = /^throttled=0x([0-9a-f]{1,8})\s*$/i.exec(output);
  if (!match) return null;
  const flags = Number.parseInt(match[1],16);
  return {undervoltage:!!(flags & 1),throttling:!!(flags & 4),
    undervoltageSinceBoot:!!(flags & (1<<16)),throttlingSinceBoot:!!(flags & (1<<18))};
}

async function getHostDiagnostics() {
  let temperatureC = null, disk = null, power = null;
  try {
    const raw = Number((await fs.readFile('/sys/class/thermal/thermal_zone0/temp','utf8')).trim());
    if (Number.isFinite(raw) && raw >= -40000 && raw < 150000) temperatureC = raw/1000;
  } catch (_) {}
  try {
    const {stdout} = await run('df',['-k','/','--output=size,used,avail'],{timeout:1500,maxBuffer:4096});
    const [total,used,avail] = stdout.trim().split('\n').pop().trim().split(/\s+/).map(Number);
    if ([total,used,avail].every(Number.isFinite)) disk = {total:total*1024,used:used*1024,avail:avail*1024};
  } catch (_) {}
  try {
    const {stdout} = await run('vcgencmd',['get_throttled'],{timeout:1000,maxBuffer:4096});
    power = parseThrottled(stdout);
  } catch (_) {}
  return {uptime:os.uptime(),memoryTotal:os.totalmem(),memoryFree:os.freemem(),load:os.loadavg(),temperatureC,power,disk};
}

module.exports = {getHostDiagnostics,parseThrottled};
