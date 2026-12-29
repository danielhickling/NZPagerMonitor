const { spawn } = require('child_process');
const { PassThrough } = require('stream');
const dgram = require('dgram');
const fs   = require('fs');
const path = require('path');
const os   = require('os');
const iconv      = require('iconv-lite');
const { insertMessage, getSetting, normCapcode, getVoiceChannelById, getAliasNameForCapcode } = require('./database');
const { broadcast }          = require('./websocket');
const { broadcastAll, notifyAll } = require('./fanout');
const { recordMessage, registerSource, unregisterSource } = require('./deadair');
const { parseLocation, geocodeAddress } = require('../utils/parseLocation');
const { resolveAliasHome } = require('../utils/aliasPlace');
const { buildDongleSourceId } = require('../utils/dongleSource');
const { loadSdrConfigIntoEnv, getDongleConfigs, getMessageNormalizations } = require('./config');
const { listAttachedDongles } = require('./rtlDevices');
const { fromEnv, validateRtlFm, planDongles } = require('../utils/rtlFmConfig');
const logger = require('../utils/logger');
const protocolSupervision = require('./protocolSupervision');
const {recordRestart} = require('./healthMetrics');
const { recordDecoded, recordFailure } = require('./receiverDiagnostics');
const multipart = require('./flexMultipart').createMultipart({
  allowAdjacent: process.env.NZ_FLEX_MULTIPART_INFER === 'true'
});

const {createLineParser} = require('../utils/decoderLine');
const parseLine = createLineParser({normCapcode, getMessageNormalizations});
const {spawnReceiver} = require('./dependencyRuntime');

// ── Build CLI args from process.env ───────────────────────────────────────────
function checkedRtlArgs(dongle) {
  const result=validateRtlFm(dongle,process.env);
  for(const warning of result.warnings)logger.warn('RTL-FM: '+warning);
  return result.args;
}
function buildRtlFmArgs() { return checkedRtlArgs(fromEnv(process.env)); }

function buildMmonArgs() {
  const e = process.env;
  const args = [];
  (e.MULTIMON_PROTOCOLS || 'POCSAG512 POCSAG1200 POCSAG2400').split(/\s+/).forEach(p => args.push('-a', p));
  args.push('-t', e.MULTIMON_INPUT_FORMAT || 'raw');
  if (e.MULTIMON_VERBOSITY)               args.push('-v', e.MULTIMON_VERBOSITY);
  if (e.MULTIMON_QUIET === '1')           args.push('-q');
  if (e.MULTIMON_POCSAG_SPECIAL === '1') args.push('-s');
  if (e.MULTIMON_POCSAG_CHARSET)          args.push('-C', e.MULTIMON_POCSAG_CHARSET); // -C POCSAG charset: US, FR, DE, SE, DK, SI
  // -f forces every message to decode as this POCSAG type ('numeric'|'alpha'|'skyper'|'auto'),
  // skipping multimon-ng's own content-based guess — confirmed in the field to misclassify
  // digit-heavy alpha messages (e.g. postal addresses) as Numeric garbage otherwise.
  if (e.MULTIMON_POCSAG_MODE)             args.push('-f', e.MULTIMON_POCSAG_MODE);
  args.push('-');
  return args;
}

// ── Dedup ─────────────────────────────────────────────────────────────────────
const dedup = require('./dedup');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Process handles ───────────────────────────────────────────────────────────
// SINGLE dongle mode (legacy — when no dongle_configs stored)
let rtlProc      = null;
let mmonProc     = null;

// MULTI dongle mode — array of { rtl, mmon } per dongle
let donglePipelines = [];  // { rtlProc, mmonProc, cfg, label }

function isMultiDongle() {
  const d = getDongleConfigs();
  return Array.isArray(d) && d.length > 1;
}

// Resolve the complete set from one enumeration; never use another
// receiver's index when a configured serial is missing or ambiguous.
async function resolveDonglePlan(configs) {
  return planDongles(configs,await listAttachedDongles());
}
function buildRtlFmArgsForDongle(dongle) { return checkedRtlArgs(dongle); }

function buildMmonArgsForDongle(dongle) {
  const e    = process.env;
  const args = [];
  const protocols = dongle.protocols || e.MULTIMON_PROTOCOLS || 'POCSAG1200';
  protocols.split(/\s+/).forEach(p => args.push('-a', p));
  args.push('-t', dongle.inputFormat || e.MULTIMON_INPUT_FORMAT || 'raw');
  const verbosity = dongle.verbosity || e.MULTIMON_VERBOSITY;
  if (verbosity) args.push('-v', verbosity);
  const quiet = dongle.quiet != null ? dongle.quiet : (e.MULTIMON_QUIET || '1');
  if (quiet === '1') args.push('-q');
  const special = dongle.pocsagSpecial || e.MULTIMON_POCSAG_SPECIAL;
  if (special === '1') args.push('-s');
  const charset = dongle.charset || e.MULTIMON_POCSAG_CHARSET;
  if (charset) args.push('-C', charset);
  const pocsagMode = dongle.pocsagMode || e.MULTIMON_POCSAG_MODE;
  if (pocsagMode) args.push('-f', pocsagMode);
  args.push('-');
  return args;
}

// ── rtl_airband (multi-channel: POCSAG + voice, one dongle) ───────────────────
// Only used by multi-dongle entries with mode:'airband'. Plain rtl_fm dongles (mode:'single',
// the default) are completely untouched by any of this.
function parseFreqHz(freq) {
  const m = /^([\d.]+)\s*([kMG])?$/i.exec(String(freq).trim());
  if (!m) return NaN;
  const mult = { k: 1e3, m: 1e6, g: 1e9 }[(m[2] || '').toLowerCase()] || 1;
  return Math.round(parseFloat(m[1]) * mult);
}

// rtl_airband's udp_stream output always sends mono 32-bit float samples at a fixed rate
// (16000Hz with NFM support, confirmed via the project's wiki — not configurable), but
// multimon-ng's raw stdin input assumes 16-bit signed PCM at 22050Hz (same assumption the
// existing rtl_fm path already relies on via `-s 22050`). Converts + resamples (simple
// streaming linear interpolation — plenty for POCSAG's low baud rate) between UDP packets.
const AIRBAND_UDP_SAMPLE_RATE = 16000;
const MULTIMON_SAMPLE_RATE    = 22050;
function createFloatToInt16Resampler(srcRate, dstRate) {
  const ratio = srcRate / dstRate;
  let carry = new Float32Array(0);
  let phase = 0;
  return function process(floatBuf) {
    const nNew = floatBuf.length >> 2;
    if (nNew === 0) return Buffer.alloc(0);
    const combined = new Float32Array(carry.length + nNew);
    combined.set(carry, 0);
    for (let i = 0; i < nNew; i++) combined[carry.length + i] = floatBuf.readFloatLE(i * 4);

    const out = [];
    let pos = phase;
    while (Math.floor(pos) + 1 < combined.length) {
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      out.push(combined[i0] + (combined[i0 + 1] - combined[i0]) * frac);
      pos += ratio;
    }
    const consumed = Math.floor(pos);
    carry = combined.slice(consumed);
    phase = pos - consumed;

    const outBuf = Buffer.alloc(out.length * 2);
    for (let i = 0; i < out.length; i++) {
      const v = Math.max(-1, Math.min(1, out[i]));
      outBuf.writeInt16LE(Math.round(v * 32767), i * 2);
    }
    return outBuf;
  };
}

// rtl_airband's "file" output turned out to be disk-archiving only (rotating, MP3-encoded
// filenames — confirmed by real log output, not a raw stream at all), so the POCSAG leg
// uses "udp_stream" instead: raw audio over a loopback UDP socket we bind and read directly.
// Deterministic per-device port, well above the ephemeral range, to avoid collisions.
function udpPortForDongle(device) {
  return 18000 + Number(device ?? 0);
}

// Distinct range from udpPortForDongle's (18000+device, device counts stay tiny) — voice
// channel ids come from the DB and this keeps them from ever colliding.
function udpPortForVoiceChannel(channelId) {
  return 19000 + Number(channelId);
}

// NOTE: RTLSDR-Airband uses libconfig syntax, NOT TOML (confirmed via a real "syntax
// error" on line 1 when this was first written as TOML — libconfig++ is one of its
// actual build dependencies). Exact field names/types are still best-effort; watch
// this dongle's log output after any config-generation change here.
function buildAirbandConfig(dongle, voiceChannels, udpPort) {
  const e = process.env;
  const pocsagEnabled = dongle.pocsagEnabled !== false;
  const pocsagHz = parseFreqHz(dongle.freq || e.RTL_FM_FREQ || '173.250M');
  const voiceHz  = voiceChannels.map(c => parseFreqHz(c.freq));
  const allHz    = pocsagEnabled ? [pocsagHz, ...voiceHz] : voiceHz;

  // A frequency string missing its k/M/G suffix (e.g. "173.4875" instead of "173.4875M")
  // parses as a near-zero Hz value and silently wrecks the center-frequency math below —
  // catch it loudly here instead of producing a nonsense capture window.
  const tooLow = [
    ...(pocsagEnabled ? [{ label: 'POCSAG', hz: pocsagHz }] : []),
    ...voiceChannels.map((c, i) => ({ label: c.description || `voice channel #${i}`, hz: voiceHz[i] })),
  ].filter(x => x.hz < 1_000_000);
  if (tooLow.length) {
    logger.warn(`airband dongle ${dongle.device}: suspiciously low frequency (missing M suffix?) for: ${tooLow.map(x => `${x.label}=${x.hz}Hz`).join(', ')}`);
  }

  const minHz = Math.min(...allHz), maxHz = Math.max(...allHz);
  const span  = maxHz - minHz;
  // Capture bandwidth needs headroom over the raw channel spread — round up to a supported rate.
  // Floor is ~1.024Msps, matching rtl_fm's own empirically-proven-stable rate on this exact
  // hardware (its logs show "Sampling at 1014300 S/s" — POCSAG has run reliably at that rate
  // for a very long time). An earlier theory that *raising* the floor toward 2.56Msps (the
  // project's documented default) would fix a periodic instability only delayed it (68s->88s,
  // never eliminated) — worth testing the rate this hardware has actually demonstrated
  // long-term stability at, rather than a higher one that was never proven here.
  const sampleRate = Math.min(2_880_000, Math.max(1_024_000, Math.ceil((span * 1.4) / 48_000) * 48_000 || 1_024_000));
  if (span > sampleRate * 0.9) {
    logger.warn(`airband dongle ${dongle.device}: channel spread (${span}Hz) is close to or exceeds capture bandwidth (${sampleRate}Hz) — some channels may not decode`);
  }
  const centerHz = Math.round((minHz + maxHz) / 2);

  // fft_size was previously a fixed 512 regardless of sample_rate, so each channel's
  // effective bandwidth (sample_rate / fft_size) swung wildly — only 2kHz/channel at our
  // 1.024Msps floor, confirmed too narrow in the field: POCSAG failed to decode (clipped
  // FSK deviation) on a config where a voice channel on the very same capture worked fine,
  // exactly matching rtl_airband's own documented low-sample-rate/default-FFT-size gotcha.
  // Target ~4kHz/channel instead, scaling with whatever sample rate gets picked above.
  const fftSize = Math.min(8192, Math.max(256, Math.pow(2, Math.round(Math.log2(sampleRate / 4000)))));

  const gainRaw = String(dongle.gain || e.RTL_FM_GAIN || '40');
  const gainLit = gainRaw.includes('.') ? gainRaw : `${gainRaw}.0`; // libconfig gain is a float field

  const pocsagChannel = `        {
            freq = ${pocsagHz};
            modulation = "nfm";
            outputs:
            (
                { type = "udp_stream"; dest_address = "127.0.0.1"; dest_port = ${udpPort}; continuous = true; }
            );
        }`;

  // Voice channels stream to our own low-latency WebSocket relay (see services/audioRelay.js)
  // instead of Icecast — each gets its own loopback UDP port, same pattern as the POCSAG
  // channel above, just consumed by a per-channel dgram listener instead of multimon-ng.
  const voiceBlocks = voiceChannels.map(c => {
    const hz = parseFreqHz(c.freq);
    const squelchLine = c.squelch ? `\n            squelch_threshold = ${c.squelch};` : '';
    // Blank means "use rtl_airband's own built-in default (200us)" — we don't impose a
    // different one unless the channel has an explicit value set.
    const tauLine = c.tau ? `\n            tau = ${c.tau};` : '';
    const port = udpPortForVoiceChannel(c.id);
    return `        {
            freq = ${hz};
            modulation = "${c.mode === 'am' ? 'am' : 'nfm'}";${squelchLine}${tauLine}
            outputs:
            (
                { type = "udp_stream"; dest_address = "127.0.0.1"; dest_port = ${port}; continuous = true; }
            );
        }`;
  });

  const allChannels = (pocsagEnabled ? [pocsagChannel, ...voiceBlocks] : voiceBlocks).join(',\n');

  return `general:
{
    fft_size = ${fftSize};
};

devices:
(
    {
        type = "rtlsdr";
        index = ${dongle.device ?? 0};
        gain = ${gainLit};
        correction = ${dongle.ppm || e.RTL_FM_PPM || '0'};
        sample_rate = ${sampleRate};
        centerfreq = ${centerHz};

        channels:
        (
${allChannels}
        );
    }
);
`;
}

// Spawns whichever process feeds POCSAG audio for this dongle, returning a uniform
// { proc, dataStream } shape regardless of mode — proc is what gets tracked/killed,
// dataStream is what gets piped into multimon-ng's stdin.
function spawnAudioSource(dongle, label) {
  if (dongle.mode === 'airband') {
    const pocsagEnabled = dongle.pocsagEnabled !== false;
    const udpPort = udpPortForDongle(dongle.device);
    const voiceChannels = (Array.isArray(dongle.voiceChannelIds) ? dongle.voiceChannelIds : [])
      .map(id => getVoiceChannelById(id))
      .filter(Boolean);
    const configText = buildAirbandConfig(dongle, voiceChannels, udpPort);
    const configPath = path.join(os.tmpdir(), `pagermonitor-airband-${dongle.device}.conf`);
    fs.writeFileSync(configPath, configText);
    logger.info(`${label} rtl_airband -c ${configPath} (${pocsagEnabled ? 'POCSAG + ' : ''}${voiceChannels.length} voice channel(s))`);

    // Bind before spawning so we're ready to receive the moment rtl_airband starts sending.
    // POCSAG leg is entirely skipped when disabled — voice-only dongle, no multimon-ng feed.
    let dataStream = null, socket = null;
    if (pocsagEnabled) {
      dataStream = new PassThrough();
      const resample = createFloatToInt16Resampler(AIRBAND_UDP_SAMPLE_RATE, MULTIMON_SAMPLE_RATE);
      socket = dgram.createSocket('udp4');
      socket.on('message', msg => dataStream.write(resample(msg)));
      socket.on('error', err => logger.warn(`${label} UDP socket error: ${err.message}`));
      socket.bind(udpPort, '127.0.0.1');
    }

    // Voice channels: one loopback socket per channel, forwarded straight into the
    // WebSocket relay (audioRelay no-ops cheaply if nobody's actually listening).
    const audioRelay = require('./audioRelay');
    const voiceSockets = voiceChannels.map(c => {
      const vSocket = dgram.createSocket('udp4');
      vSocket.on('message', msg => { audioRelay.pushLocalFrame(c.id, msg); audioRelay.reportLocalActivitySample(c.id, msg); });
      vSocket.on('error', err => logger.warn(`${label} voice channel ${c.id} UDP socket error: ${err.message}`));
      vSocket.bind(udpPortForVoiceChannel(c.id), '127.0.0.1');
      return vSocket;
    });

    const proc = spawn('rtl_airband', ['-F', '-c', configPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', () => {}); // never consumed elsewhere — drain so it can't block rtl_airband on a full pipe
    return { proc, dataStream, socket, voiceSockets, configPath };
  }
  const rtlArgs = buildRtlFmArgsForDongle(dongle);
  const proc = spawnReceiver('rtl_fm', rtlArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  return { proc, dataStream: proc.stdout, rtlArgs };
}

// ── State ─────────────────────────────────────────────────────────────────────
let expectedRunning  = false; // intentional stop is not an outage
let stopping         = false;   // true while we are intentionally tearing down
let restartTimer     = null;
let consecutiveFails = 0;
let isFirstStart     = true;
let generation       = 0;
let diagnosticLease = null;
let singleDongleWatchdog = null;
let logBuffer        = [];
const MAX_LOG_LINES  = 300;

const sdrStatus = {
  running: false, startedAt: null, restarts: 0,
  lastMessage: null, error: null, rtlArgs: [], mmonArgs: [],
  freq: '', protocols: [],
};

function getStatus() { return { ...sdrStatus, expectedRunning, protocolAlerts: protocolSupervision.alerts() }; }
function getLogs()   { return [...logBuffer]; }

const tuneKey = value => String(value||'').split(':').map(v=>v.trim()).join(':');
const dongleTune = d => tuneKey(d.freq || process.env.RTL_FM_FREQ || (d.mode==='airband'?'173.250M':'152.240M'));
const singleTune = () => tuneKey(process.env.RTL_FM_FREQ || '152.240M');
function getReceiverHealth() {
  const flag = (args, name) => Array.isArray(args) && args.includes(name) ? args[args.indexOf(name)+1] : null;
  const configured = getDongleConfigs();
  if (Array.isArray(configured) && configured.length > 1) return configured.map(d => {
    const id = buildDongleSourceId(d);
    const p = donglePipelines.find(p => buildDongleSourceId(p.cfg) === id);
    const running = p?.state.running === true && !p?.state.error &&
      p?.rtlProc?.exitCode == null && p?.rtlProc?.signalCode == null &&
      p?.mmonProc?.exitCode == null && p?.mmonProc?.signalCode == null;
    return {source_id:id,label:d.label || id,serial:d.serial || null,device:p?.cfg.device ?? d.device,
      frequency:p?.tunedFrequency || dongleTune(d),
      protocols:p?.mmonArgs ? protocolSupervision.protocolsFromArgs(p.mmonArgs) :
        d.mode==='airband'&&d.pocsagEnabled===false ? [] :
        protocolSupervision.normalizeProtocols(d.protocols||process.env.MULTIMON_PROTOCOLS||'POCSAG1200'),
      restartable:(p?.cfg.mode||d.mode)!=='airband',
      gain:p?.cfg.mode === 'airband'||!p?.rtlArgs ? null : flag(p.rtlArgs,'-g')||'auto',
      ppm:p?.cfg.mode === 'airband' || !p ? null : flag(p.rtlArgs,'-p') || '0',
      running,diagnostic:!!p && diagnosticLease?.pipeline===p,active:!!p,startedAt:p?.state.startedAt || null,lastMessage:p?.state.lastMessage || null,
      failed:!!p?.state.error && !running};
  });
  if (process.env.DISABLE_SDR === 'true' && !rtlProc) return [];
  const running = !!rtlProc && sdrStatus.running && !sdrStatus.error &&
    rtlProc.exitCode == null && rtlProc.signalCode == null && mmonProc?.exitCode == null && mmonProc?.signalCode == null;
  return [{source_id:'sdr',label:'Local receiver',serial:null,device:flag(sdrStatus.rtlArgs,'-d'),
    frequency:rtlProc ? sdrStatus.freq : singleTune(),
    protocols:protocolSupervision.protocolsFromArgs(rtlProc ? sdrStatus.mmonArgs : buildMmonArgs()),
    restartable:true,
    gain:rtlProc ? flag(sdrStatus.rtlArgs,'-g')||'auto' : null,
    ppm:rtlProc ? flag(sdrStatus.rtlArgs,'-p') || '0' : null,
    running,active:!!rtlProc,failed:!!sdrStatus.error && !running && expectedRunning,
    startedAt:rtlProc ? sdrStatus.startedAt : null,lastMessage:sdrStatus.lastMessage || null}];
}

function addLog(source, line) {
  const entry = { ts: new Date().toISOString(), source, line };
  logBuffer.push(entry);
  if (logBuffer.length > MAX_LOG_LINES) logBuffer.shift();
  broadcast({ type: 'log', ...entry });
}

// ── Kill only OUR child processes ─────────────────────────────────────────────
function killOwnProcesses() {
  clearInterval(singleDongleWatchdog); singleDongleWatchdog = null;
  try { if (rtlProc) rtlProc.stdout?.unpipe(); } catch (_) {}
  try { if (mmonProc) mmonProc.kill('SIGTERM'); } catch (_) {}
  try { if (rtlProc)  rtlProc.kill('SIGTERM'); } catch (_) {}
  rtlProc  = null;
  mmonProc = null;
}

// ── Start ─────────────────────────────────────────────────────────────────────
async function startSdrPipeline({recovery=false}={}) {
  if (stopping || diagnosticLease) return;
  expectedRunning=true;

  killOwnProcesses();
  stopMultiDonglePipelines();
  const myGen = ++generation;

  if (isFirstStart) {
    logger.info('First start — waiting 3s for USB to settle…');
    await sleep(3000);
    isFirstStart = false;
  }
  if (myGen !== generation || stopping) return;

  loadSdrConfigIntoEnv();

  // ── Multi-dongle mode ─────────────────────────────────────────────────────
  const rawDongles = getDongleConfigs();
  if (Array.isArray(rawDongles) && rawDongles.length > 1) {
    logger.info(`Starting ${rawDongles.length} SDR dongles in parallel`);
    const plan = await resolveDonglePlan(rawDongles);
    const dongles = plan.map(r=>r.cfg);
    if (myGen !== generation) return; // superseded while we were enumerating hardware
    donglePipelines       = plan.map((r,i)=>startPlannedDongle(r, `[dongle-${r.cfg.device ?? i}]`, myGen));
    if(recovery)for(const d of dongles)recordRestart(buildDongleSourceId(d));
    sdrStatus.running     = false;
    sdrStatus.startedAt   = new Date().toISOString();
    sdrStatus.error       = null;
    sdrStatus.rtlArgs     = null;   // not applicable in multi-dongle mode
    sdrStatus.mmonArgs    = null;
    sdrStatus.freq        = dongles.map(d => d.freq).join(', ');
    sdrStatus.protocols   = dongles.map(d => d.protocols || process.env.MULTIMON_PROTOCOLS || '');
    sdrStatus.dongleCount = dongles.length;
    sdrStatus.dongleStatuses = donglePipelines.map(p => ({
      device: p.cfg.device, freq: p.cfg.freq, protocols: p.cfg.protocols, label: p.label,
      nickname: p.cfg.label || null, serial: p.cfg.serial || null,
      running: false, error: p.state.error, lastMessage: null,
      rtlArgs: p.rtlArgs, mmonArgs: p.mmonArgs,
    }));
    broadcast({ type: 'sdr_status', status: getStatus() });
    consecutiveFails = 0;
    return;
  }

  // Single dongle — clear multi-dongle state so the status bar switches back to the single-dot view
  sdrStatus.dongleCount    = 1;
  sdrStatus.dongleStatuses = null;

  // ── Single dongle mode (original) ─────────────────────────────────────────
  let rtlArgs;
  try { rtlArgs=buildRtlFmArgs(); }
  catch (err) {
    sdrStatus.running=false; sdrStatus.error=err.message; sdrStatus.rtlArgs=null;
    addLog('system','Invalid receiver configuration: '+err.message);
    broadcast({type:'sdr_status',status:getStatus()});
    return;
  }
  const mmonArgs = buildMmonArgs();
  const tunedFrequency = singleTune();
  logger.info(`rtl_fm ${rtlArgs.join(' ')}`);
  logger.info(`multimon-ng ${mmonArgs.join(' ')}`);

  try {
    rtlProc  = spawnReceiver('rtl_fm',      rtlArgs,  { stdio: ['ignore', 'pipe', 'pipe'] });
    mmonProc = spawnReceiver('multimon-ng', mmonArgs, { stdio: ['pipe',   'pipe', 'pipe'] });

    logger.info(`Spawned rtl_fm PID=${rtlProc.pid}  multimon-ng PID=${mmonProc.pid}`);
    registerSource('sdr');
    if(recovery)recordRestart('sdr');

    const rtlTap = new PassThrough();
    let lastRtlMs = Date.now();
    rtlTap.on('data', () => {
      lastRtlMs = Date.now();
      if (!sdrStatus.running && myGen === generation) {
        sdrStatus.running = true;
        broadcast({ type: 'sdr_status', status: getStatus() });
      }
    });
    rtlTap.on('error', () => {});
    rtlProc.stdout.pipe(rtlTap);
    rtlTap.pipe(mmonProc.stdin);
    rtlProc.stdout.on('error', () => {});
    mmonProc.stdin.on('error',  () => {});
    singleDongleWatchdog = setInterval(() => {
      if (myGen !== generation) { clearInterval(singleDongleWatchdog); singleDongleWatchdog = null; return; }
      if (Date.now() - lastRtlMs > 20000) {
        clearInterval(singleDongleWatchdog); singleDongleWatchdog = null;
        addLog('system', 'rtl_fm watchdog: no audio data for 20s — restarting');
        sdrStatus.running = false;
        sdrStatus.error   = 'rtl_fm stalled';
        recordFailure('sdr', process.env.RTL_FM_FREQ, null, true);
        broadcast({ type: 'sdr_status', status: getStatus() });
        if (!stopping) scheduleRestart();
      }
    }, 10000);

    rtlProc.stderr.on('data', d => {
      d.toString().split('\n').forEach(l => { l = l.trim(); if (l) { logger.debug(`rtl_fm: ${l}`); addLog('rtl_fm', l); } });
    });
    mmonProc.stderr.on('data', d => {
      d.toString().split('\n').forEach(l => { l = l.trim(); if (l) { logger.debug(`mmon: ${l}`); addLog('mmon', l); } });
    });

    // Smart charset decode for Š Č Ž:
    // Try UTF-8 first. If it produces replacement chars (U+FFFD), the data is
    // Latin-1/ISO-8859-2 so we re-decode with iconv. Handles both multimon-ng builds.
    let lineBuffer = '';
    mmonProc.stdout.on('data', chunk => {
      if (myGen !== generation) return;
      let text = chunk.toString('utf8');
      if (text.includes('\uFFFD')) {
        text = iconv.decode(chunk, 'ISO-8859-2');
      }
      lineBuffer += text;
      const lines = lineBuffer.split('\n');
      lineBuffer  = lines.pop();
      for (const line of lines) {
        const t = line.trim();
        if (t) { addLog('decode', t); handleLine(t, 'sdr', {freq:tunedFrequency}); }
      }
    });

    rtlProc.on('error', err => {
      if (myGen !== generation) return;
      sdrStatus.running = false;
      addLog('rtl_fm', `ERROR: ${err.message}`);
      sdrStatus.error = err.message;
      if (!stopping) { recordFailure('sdr', process.env.RTL_FM_FREQ); scheduleRestart(); }
    });
    mmonProc.on('error', err => {
      if (myGen !== generation) return;
      sdrStatus.running = false;
      addLog('mmon', `ERROR: ${err.message}`);
      sdrStatus.error = err.message;
      if (!stopping) { recordFailure('sdr', process.env.RTL_FM_FREQ); scheduleRestart(); }
    });

    // exit handler — only restart if WE didn't cause the exit
    rtlProc.on('exit', (code, signal) => {
      if (myGen !== generation) return;
      addLog('rtl_fm', `exited (code=${code} signal=${signal})`);
      sdrStatus.running = false;
      if (!stopping) { recordFailure('sdr', process.env.RTL_FM_FREQ); scheduleRestart(); }
    });
    mmonProc.on('exit', (code, signal) => {
      if (myGen !== generation) return;
      addLog('mmon', `exited (code=${code} signal=${signal})`);
      sdrStatus.running = false;
      if (!stopping) { recordFailure('sdr', process.env.RTL_FM_FREQ); scheduleRestart(); }
    });

    sdrStatus.startedAt = new Date().toISOString();
    sdrStatus.error     = null;
    sdrStatus.rtlArgs   = rtlArgs;
    sdrStatus.mmonArgs  = mmonArgs;
    sdrStatus.freq      = tunedFrequency;
    sdrStatus.protocols = (process.env.MULTIMON_PROTOCOLS || '').split(/\s+/);
    consecutiveFails    = 0;
    logger.info('SDR pipeline spawned — waiting for audio data');

  } catch (err) {
    logger.error(`Failed to spawn: ${err.message}`);
    sdrStatus.error   = err.message;
    sdrStatus.running = false;
    addLog('system', `FATAL: ${err.message}`);
    if (!stopping) scheduleRestart();
  }
}

// ── Stop (intentional) ────────────────────────────────────────────────────────
function stopSdrPipeline() {
  diagnosticLease = null; // shutdown supersedes any outstanding diagnostic restoration
  expectedRunning=false;
  stopping = true;
  ++generation; // Intentional teardown must not count or restart stale child events.
  multipart.clear();
  clearTimeout(restartTimer);
  restartTimer = null;
  killOwnProcesses();
  stopMultiDonglePipelines();
  unregisterSource('sdr');
  sdrStatus.running = false;
  if (sdrStatus.dongleStatuses) sdrStatus.dongleStatuses = sdrStatus.dongleStatuses.map(d => ({...d,running:false}));
  broadcast({ type: 'sdr_status', status: getStatus() });
  logger.info('SDR pipeline stopped');
  stopping = false;
}

// ── Restart (manual, from admin panel) ───────────────────────────────────────
async function restartSdrPipeline({recovery=false}={}) {
  if (diagnosticLease) throw new Error('RF diagnostics are running');
  logger.info('Receiver restart…');
  stopping = true;
  const restartGen = ++generation;
  multipart.clear();
  clearTimeout(restartTimer);
  restartTimer = null;
  killOwnProcesses();
  stopMultiDonglePipelines();
  sdrStatus.running = false;
  await sleep(1500);
  if (generation !== restartGen) return;
  stopping = false;
  await startSdrPipeline({recovery});
}

// ── Auto-restart after unexpected exit ────────────────────────────────────────
function scheduleRestart() {
  if (restartTimer || stopping || diagnosticLease) return;
  consecutiveFails++;
  // Exponential back-off: 5s, 10s, 20s, 40s … max 60s
  const delay = Math.min(5000 * Math.pow(2, consecutiveFails - 1), 60_000);
  sdrStatus.restarts++;
  broadcast({ type: 'sdr_status', status: getStatus() });
  logger.info(`Auto-restart in ${Math.round(delay / 1000)}s (attempt ${consecutiveFails})`);
  restartTimer = setTimeout(async () => {
    restartTimer = null;
    await startSdrPipeline({recovery:true});
  }, delay);
}

// Alias so the multi-dongle spawner code compiles — sourceId is threaded through
const handleDecodedMessage = (msg, sourceId = 'sdr', receiver = {}) => handleLine(msg.raw || '', sourceId, receiver);

function handleLine(line, sourceId = 'sdr', receiver = {}) {
  let parsed = parseLine(line);
  if (!parsed) return;
  const tuned = String(receiver.freq || (sourceId === 'sdr' ? process.env.RTL_FM_FREQ || '' : ''));
  // A scanning receiver has no per-message frequency in multimon-ng output.
  const frequency = /^\d+(?:\.\d+)?[kKmMgG]?$/.test(tuned.trim()) ? tuned.trim() : null;
  const serial = receiver.serial || null;
  protocolSupervision.record(sourceId,tuneKey(tuned),parsed.protocol);
  const stats = recordDecoded(parsed, sourceId, frequency, serial);
  if (process.env.NZ_FLEX_MULTIPART !== 'false') parsed = multipart.accept(parsed, sourceId, frequency);
  const provenance = {protocol:parsed.protocol,funcbits:parsed.funcbits,
    client_id:sourceId !== 'sdr' ? sourceId : null,receiver_serial:serial,
    frequency,multipart_status:parsed.multipart_status || null};
  if (parsed.multipart_status === 'verified') stats.increment('verified');
  if (parsed.multipart_status === 'inferred') stats.increment('inferred');
  const dedupResult = dedup.evaluate(parsed.capcode, parsed.message, parsed.protocol, parsed.funcbits, parsed.multipart_status);
  if (dedupResult.duplicate) {
    stats.increment('deduped');
    if (dedupResult.update) {
      const { id } = dedupResult.update;
      try {
        const coords = require('./database').updateDecodedMessage(id, parsed.message, parsed.raw, provenance);
        if (!coords) { dedup.clearCache(); return; }
        dedup.recordUpdate(dedupResult.update, parsed.message);
        broadcast({ type: 'message_update', id, message: parsed.message, ...coords, ...provenance });
        if (!parsed.linkIncomplete && parsed.multipart_status !== 'inferred' && coords.lat == null && coords.lng == null &&
            (String(parsed.protocol).toUpperCase() === 'FLEX' || /^POCSAG(?:512|1200|2400)?$/i.test(String(parsed.protocol))) &&
            String(getSetting('site_settings', {}).geocodeCountry).toLowerCase() === 'nz') {
          const revised = parseLocation(parsed.message, 'nz', null, parsed.protocol);
          if (String(parsed.protocol).toUpperCase() === 'FLEX' || revised.candidates?.alnzPocsagIntersections || revised.candidates?.alnzPocsagUnit || revised.candidates?.nzPocsagRoad) geocodeAddress(revised.candidates || [], 'nz', parsed.message, null)
            .then(result => {
              if (!result) {
                void require('./nzLocalAI').enrichMessage(id,{text:parsed.message,protocol:parsed.protocol,country:'nz',
                  candidates:revised.candidates,partial:parsed.linkIncomplete||parsed.multipart_status==='partial'||parsed.multipart_status==='inferred'});
                return;
              }
              const patch = require('./database').saveResolvedLocation(id, parsed.message, result);
              if (patch) broadcast({ type: 'message_location', id, ...patch });
            }).catch(e => logger.warn('Revised message geocoding failed: ' + e.message));
        }
        addLog('system', `[dedup] updated #${id} ${parsed.capcode} with clearer retransmission`);
      } catch (_) {}
    } else {
      addLog('system', `[dedup] ${parsed.capcode} "${parsed.message.substring(0, 40)}"`);
    }
    return;
  }

  const timestamp = new Date().toISOString();
  const geocodeCountry = (getSetting('site_settings', {}).geocodeCountry || '');
  // Soft geographic anchor for this capcode's reporting unit, derived from its
  // alias name — used to disambiguate settlement name clashes and as a fallback
  // settlement when the message text names none. See utils/aliasPlace.js.
  const aliasName = getAliasNameForCapcode(parsed.capcode);
  const homeHint  = aliasName ? resolveAliasHome(aliasName, geocodeCountry) : null;
  const location = parsed.linkIncomplete || parsed.multipart_status === 'inferred' ? {lat:null,lng:null,candidates:[]} : parseLocation(parsed.message, geocodeCountry, homeHint, parsed.protocol);
  const { lat, lng } = location;
  // Raw, alias-agnostic — alias/group naming is resolved per-org at broadcast/read
  // time (an alias can differ per org, or be a global shared default; see services/fanout.js).
  const rawMsg = {
    timestamp, ...parsed, ...provenance, lat, lng, alias: null,
    client_id: sourceId !== 'sdr' ? sourceId : null,
  };

  const id     = insertMessage(rawMsg);
  stats.increment('stored');
  dedup.recordInsert(parsed.capcode, parsed.message, id, parsed.protocol, parsed.funcbits, parsed.multipart_status);
  const perOrg = broadcastAll(rawMsg, id); // resolves alias/group + applies each org's feed filter

  recordMessage(sourceId);
  sdrStatus.lastMessage = timestamp;

  // Geocode address first if no explicit coords, so notifications include a map link.
  // Runs once for the shared raw message, not per-org — location isn't org-specific.
  ;(async () => {
    let coordsPatch = null;
    if (!lat && !parsed.linkIncomplete && parsed.multipart_status !== 'inferred') {
      const result = await geocodeAddress(location.candidates || [], geocodeCountry, parsed.message, homeHint).catch(() => null);
      if (!result && String(geocodeCountry).toLowerCase()==='nz') {
        void require('./nzLocalAI').enrichMessage(id,{text:parsed.message,protocol:parsed.protocol,country:geocodeCountry,
          candidates:location.candidates,partial:parsed.linkIncomplete||parsed.multipart_status==='partial'||parsed.multipart_status==='inferred'});
      }
      if (result) {
        try {
          const patch = require('./database').saveResolvedLocation(id, parsed.message, result);
          if (patch) {
            broadcast({ type: 'message_location', id, ...patch });
            // The user requested a map reference only; do not send approximate
            // coordinates as an incident location in external notifications.
            if (!patch.location_approximate) coordsPatch = patch;
          }
        } catch (e) { logger.warn('Location database update failed: ' + e.message); }
      }
    }
    await notifyAll(perOrg, coordsPatch);
  })();

  logger.info(`[${rawMsg.protocol}] ${rawMsg.capcode}: ${rawMsg.message.substring(0, 80)}`);
}

// A missing or invalid receiver remains visible as stopped; healthy receivers
// keep receiving. Only the waiting receiver is retried after fresh enumeration.
function startPlannedDongle(result,label,myGen){
  if(!result.error){
    try{return spawnDonglePipeline(result.cfg,label,myGen);}
    catch(e){result={...result,error:e.message};}
  }
  const cfg=result.cfg,source=buildDongleSourceId(cfg);
  const state={running:false,error:result.error,lastMessage:null,startedAt:null};
  logger.warn(label+' '+state.error);
  registerSource(source);
  let timer=null,retired=false;
  const current=()=>!retired&&!stopping&&myGen===generation;
  function retry(){
    if(timer||!current())return false;
    timer=setTimeout(async()=>{
      timer=null;
      if(!current())return;
      if(diagnosticLease){retry();return;}
      try{
        const index=donglePipelines.findIndex(p=>p.state===state);
        if(index<0)return;
        const planned=await resolveDonglePlan(donglePipelines.map(p=>p.cfg));
        if(!current()||diagnosticLease){retry();return;}
        const next=planned[index];
        if(!next||next.error){state.error=next?.error||'Receiver unavailable';broadcastDongleStatus();retry();return;}
        if(donglePipelines.some((p,j)=>j!==index&&p.rtlProc&&p.rtlProc.exitCode==null&&p.rtlProc.signalCode==null&&
          String(p.cfg.device)===String(next.cfg.device)&&(!p.cfg.serial||p.cfg.mode==='airband'||next.cfg.mode==='airband'))){
          state.error='USB index changed; restart receivers to safely reassign this device.';broadcastDongleStatus();retry();return;
        }
        retired=true;
        donglePipelines[index]=startPlannedDongle(next,label,myGen);
        recordRestart(source);broadcastDongleStatus();
      }catch(e){state.error=e.message;if(current()){broadcastDongleStatus();retry();}}
    },10000);
    return true;
  }
  retry();
  return {cfg,label,state,rtlProc:null,mmonProc:null,rtlArgs:null,mmonArgs:null,tunedFrequency:dongleTune(cfg),
    dispose:()=>{retired=true;clearTimeout(timer);},idle:()=>false,requestRestart:()=>false,requestRetry:retry};
}

// ── Multi-dongle pipeline spawner ─────────────────────────────────────────────
function spawnDonglePipeline(dongle, label, myGen) {
  const dongleSourceId = buildDongleSourceId(dongle);
  const tunedFrequency=dongleTune(dongle);
  const receiver={...dongle,freq:tunedFrequency};
  let retired=false, perDongleTimer=null, retrying=false;
  const isCurrent=()=>!retired&&myGen===generation;
  registerSource(dongleSourceId);
  const sourceName = dongle.mode === 'airband' ? 'rtl_airband' : 'rtl_fm';
  logger.info(`${label} Starting: device=${dongle.device} freq=${dongle.freq || process.env.RTL_FM_FREQ} mode=${dongle.mode || 'single'}`);

  const state = { running: false, error: null, startedAt: new Date().toISOString(), restarts: 0, lastMessage: null };

  const { proc: rtl, dataStream, rtlArgs, socket, voiceSockets, configPath } = spawnAudioSource(dongle, label);

  // Liveness/watchdog is fed by whichever streams this dongle actually has — the POCSAG
  // leg (when present) and every voice channel (rtl_airband's "continuous = true" output
  // means voice sockets emit steadily regardless of squelch, so this is a reliable heartbeat
  // even for a voice-only dongle with no POCSAG leg at all).
  let lastDataMs = Date.now();
  const markAlive = () => {
    if(!isCurrent())return;
    lastDataMs = Date.now();
    if (!state.running && !state.error && isCurrent()) {
      state.running = true;
      broadcastDongleStatus();
    }
  };
  (voiceSockets || []).forEach(vSocket => vSocket.on('message', markAlive));

  // No POCSAG leg (voice-only airband dongle) → no multimon-ng process at all.
  const mmonArgs = dataStream ? buildMmonArgsForDongle(dongle) : null;
  const mmon     = dataStream ? spawnReceiver('multimon-ng', mmonArgs, { stdio: ['pipe', 'pipe', 'pipe'] }) : null;

  if (dataStream && mmon) {
    const tap = new PassThrough();
    tap.on('data', markAlive);
    tap.on('error', () => {});
    dataStream.pipe(tap);
    tap.pipe(mmon.stdin);
    dataStream.on('error', () => {});
    mmon.stdin.on('error',  () => {});
  }

  const watchdog = setInterval(() => {
    if (!isCurrent()) { clearInterval(watchdog); return; }
    if (Date.now() - lastDataMs > 20000) {
      clearInterval(watchdog);
      logger.warn(`${label} watchdog: no audio data for 20s — restarting`);
      if (!stopping) onFail('watchdog', `${sourceName} stalled`);
    }
  }, 10000);

  rtl.stderr.on('data',  d => d.toString().split('\n').forEach(l => { if (l.trim()) addLog(sourceName,  `${label} ${l.trim()}`); }));
  if (mmon) mmon.stderr.on('data', d => d.toString().split('\n').forEach(l => { if (l.trim()) addLog('mmon', `${label} ${l.trim()}`); }));

  let buf = '';
  if (mmon) mmon.stdout.on('data', chunk => {
    if (!isCurrent()) return;
    let text = chunk.toString('utf8');
    if (text.includes('\uFFFD')) text = iconv.decode(chunk, 'ISO-8859-2');
    buf += text;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      const t = line.trim(); if (!t) continue;
      const msg = parseLine(t); if (!msg) continue;
      state.lastMessage = new Date().toISOString();
      logger.info(`${label} [${msg.protocol}] ${msg.capcode}: ${msg.message}`);
      handleDecodedMessage(msg, dongleSourceId, receiver);
    }
  });


  // A retired pipeline must not deliver buffered pages or trigger a second
  // recovery when either of its children exits.
  function dispose(){
    retired=true; clearTimeout(perDongleTimer); perDongleTimer=null;
    clearInterval(watchdog);
    try { dataStream?.unpipe(); dataStream?.destroy(); } catch (_) {}
    try { mmon?.kill('SIGTERM'); } catch (_) {}
    try { rtl?.kill('SIGTERM'); } catch (_) {}
    try { socket?.close(); } catch (_) {}
    for(const s of voiceSockets||[])try{s.close();}catch(_){}
  }
  const maintenanceBusy=()=>{try{return require('./webUpdateJob').busy();}catch(_){return true;}};
  const schedulePerDongleRestart = (supervised=false) => {
    if (perDongleTimer || retrying || stopping || diagnosticLease || !isCurrent()) return false;
    if(supervised && (maintenanceBusy()||!state.running||state.error||dongle.mode==='airband'))return false;
    perDongleTimer = setTimeout(async () => {
      perDongleTimer = null; retrying=true;
      try{
        if (stopping || diagnosticLease || !isCurrent()) return;
        if(supervised && !state.error && (maintenanceBusy()||!protocolSupervision.canRestart(dongleSourceId,tunedFrequency)))return;
        const idx = donglePipelines.findIndex(p => p.state === state);
        if (idx === -1) return;
        // Resolve all current assignments, not a stale numeric fallback.
        const plan=await resolveDonglePlan(donglePipelines.map(p=>p.cfg));
        const resolved=plan[idx];
        if (stopping || diagnosticLease || !isCurrent() || (supervised&&!state.error&&(maintenanceBusy()||!protocolSupervision.canRestart(dongleSourceId,tunedFrequency)))) return;
        if(supervised&&(resolved.error||String(resolved.cfg.device)!==String(dongle.device)))return;
        logger.info(`${label} ${supervised?'Protocol supervision: restarting this receiver':'Retrying dongle'}…`);
        dispose(); state.running=false; broadcastDongleStatus();
        // Release USB before opening it again; a user stop or update supersedes this retry.
        await sleep(1500);
        if(stopping||myGen!==generation)return;
        const idx2=donglePipelines.findIndex(p=>p.state===state);
        if(idx2===-1)return;
        const fresh=(await resolveDonglePlan(donglePipelines.map(p=>p.cfg)))[idx2];
        if(stopping||myGen!==generation||donglePipelines[idx2]?.state!==state)return;
        if(!fresh.error&&donglePipelines.some((p,j)=>j!==idx2&&p.rtlProc&&p.rtlProc.exitCode==null&&p.rtlProc.signalCode==null&&
          String(p.cfg.device)===String(fresh.cfg.device)&&(!p.cfg.serial||p.cfg.mode==='airband'||fresh.cfg.mode==='airband')))
          fresh.error='USB index changed; restart receivers to safely reassign this device.';
        donglePipelines[idx2]=startPlannedDongle(fresh,label,myGen);
        recordRestart(dongleSourceId);
        broadcastDongleStatus();
      }catch(e){
        if(myGen===generation&&!stopping){
          state.running=false;state.error='Receiver retry failed: '+e.message;
          broadcastDongleStatus();scheduleRestart();
        }
      }finally{
        retrying=false;
        // An ordinary process failure that coincided with a cancelled optional
        // recovery still has its existing recovery path.
        if(isCurrent()&&state.error&&!stopping&&!perDongleTimer&&!restartTimer)schedulePerDongleRestart();
      }
    }, supervised?0:5000);
    return true;
  };

  const onFail = (src, err) => {
    if(!isCurrent()||stopping)return;
    state.running = false;
    state.error   = err;
    recordFailure(dongleSourceId, dongle.freq, dongle.serial, src === 'watchdog');
    broadcastDongleStatus();
    schedulePerDongleRestart();
  };

  const onExit = (src) => (c, s) => {
    if (!isCurrent()) return;
    logger.info(`${label} ${src} exited (${c}/${s})`);
    if (!stopping) onFail(src, `${src} exited (${c}/${s})`);
  };
  rtl.on('exit',  onExit(sourceName));
  if (mmon) mmon.on('exit', onExit('multimon-ng'));
  rtl.on('error',  e => { if (!isCurrent()) return; logger.error(`${label} ${sourceName}: ${e.message}`);  if (!stopping) onFail(sourceName,  e.message); });
  if (mmon) mmon.on('error', e => { if (!isCurrent()) return; logger.error(`${label} mmon: ${e.message}`);     if (!stopping) onFail('mmon',    e.message); });

  return { rtlProc: rtl, mmonProc: mmon, dataStream, cfg: dongle, label, state, watchdog, rtlArgs, mmonArgs, socket, voiceSockets, configPath, tunedFrequency, dispose, idle:()=>!retired&&!perDongleTimer&&!retrying&&state.running&&!state.error, requestRetry:()=>schedulePerDongleRestart(), requestRestart:()=>schedulePerDongleRestart(true) };
}

function broadcastDongleStatus() {
  const dongles = donglePipelines.map(p => ({
    device:      p.cfg.device,
    freq:        p.cfg.freq,
    label:       p.label,
    nickname:    p.cfg.label || null,
    serial:      p.cfg.serial || null,
    running:     p.state.running,
    error:       p.state.error,
    lastMessage: p.state.lastMessage,
    rtlArgs:     p.rtlArgs,
    mmonArgs:    p.mmonArgs,
  }));
  const allOk = dongles.every(d => d.running);
  sdrStatus.dongleStatuses = dongles;
  sdrStatus.running = allOk || dongles.some(d => d.running); // overall: running if any is up
  broadcast({ type: 'sdr_status', status: getStatus() });
}

function stopMultiDonglePipelines() {
  for (const p of donglePipelines) {
    try { p.dispose(); } catch (_) {}
    try { unregisterSource(buildDongleSourceId(p.cfg)); } catch (_) {}
  }
  donglePipelines = [];
}

// Only local plain rtl_fm receivers are eligible. Never restart an unrelated
// receiver, a voice/airband pipeline, a remote client or the operating system.
function restartSupervisedReceiver(source,frequency){
  if(stopping||restartTimer||diagnosticLease||process.env.DISABLE_SDR==='true')return false;
  try{if(require('./webUpdateJob').busy())return false;}catch(_){return false;}
  const matches=getReceiverHealth().filter(r=>r.source_id===source && r.frequency===frequency);
  if(matches.length!==1||!matches[0].running||!matches[0].restartable)return false;
  if(source==='sdr'&&!donglePipelines.length&&rtlProc){
    restartSdrPipeline({recovery:true}).catch(e=>logger.error('Protocol receiver restart failed: '+e.message));
    return true;
  }
  const matchesP=donglePipelines.filter(p=>buildDongleSourceId(p.cfg)===source&&p.tunedFrequency===frequency);
  return matchesP.length===1&&matchesP[0].requestRestart();
}
// Commission only an explicitly identified, running plain RTL-FM receiver.
function diagnosticCandidates(){
  if(!expectedRunning||stopping||restartTimer||diagnosticLease||donglePipelines.length<2||
    process.env.DISABLE_SDR==='true'||!donglePipelines.every(p=>p.idle()))return [];
  return donglePipelines.filter(p=>{
    const serial=String(p.cfg.serial||'').trim(),f=parseFreqHz(p.tunedFrequency);
    return serial && donglePipelines.filter(q=>String(q.cfg.serial||'').trim()===serial).length===1 &&
      donglePipelines.filter(q=>String(q.cfg.device)===String(p.cfg.device)).length===1 &&
      p.cfg.mode!=='airband'&&Array.isArray(p.rtlArgs)&&p.rtlArgs.includes('-g')&&!p.rtlArgs.some(a=>['-T','-D','-O','direct','offset'].includes(a)) &&
      Number.isFinite(f)&&f>=24000000&&f<=1700000000;
  }).map(p=>({source:buildDongleSourceId(p.cfg),serial:p.cfg.serial,frequency:p.tunedFrequency,
    frequencyHz:parseFreqHz(p.tunedFrequency),gain:p.rtlArgs[p.rtlArgs.indexOf('-g')+1],
    ppm:p.rtlArgs.includes('-p')?p.rtlArgs[p.rtlArgs.indexOf('-p')+1]:'0'}));
}
function reserveDiagnostic(source,attached){
  const candidate=diagnosticCandidates().find(c=>c.source===source);
  if(!candidate)throw new Error('Choose a running, serial-identified plain FM receiver; all local pipelines must be stable.');
  if(require('./webUpdateJob').busy())throw new Error('System maintenance is running.');
  const pipeline=donglePipelines.find(p=>buildDongleSourceId(p.cfg)===source);
  if(!Array.isArray(attached)||!donglePipelines.every(p=>p.cfg.serial&&
    attached.filter(d=>d.serial===p.cfg.serial).length===1&&
    attached.some(d=>d.serial===p.cfg.serial&&String(d.index)===String(p.cfg.device))))
    throw new Error('All local dongles must have unique detected serials and matching device indexes.');
  const lease={pipeline,candidate,generation};
  diagnosticLease=lease;
  pipeline.dispose(); pipeline.state.running=false; pipeline.state.error=null;
  unregisterSource(source);
  broadcastDongleStatus();
  return lease;
}
const leased = lease => diagnosticLease===lease && generation===lease.generation && expectedRunning;
async function diagnosticDevice(lease,{restoring=false}={}){
  if(!leased(lease))throw new Error('Receiver reservation ended.');
  const list=await require('./rtlDevices').listAttachedDongles();
  if(!leased(lease))throw new Error('Receiver reservation ended.');
  const matches=list.filter(d=>d.serial===lease.candidate.serial);
  // Never use the normal index fallback during a diagnostic. Require the
  // same USB topology as the running configuration on every stage.
  if(matches.length!==1||String(matches[0].index)!==String(lease.pipeline.cfg.device)||
    (!restoring&&donglePipelines.some(p=>p!==lease.pipeline&&p.cfg.serial&&
      (list.filter(d=>d.serial===p.cfg.serial).length!==1||!list.some(d=>d.serial===p.cfg.serial&&String(d.index)===String(p.cfg.device))))))
    throw new Error('USB device identity/order changed. Reconnect and restart receivers before retrying.');
  return matches[0].index;
}
async function waitDiagnosticRelease(lease){
  const children=[lease.pipeline.rtlProc,lease.pipeline.mmonProc].filter(Boolean);
  const exited=p=>p.exitCode!=null||p.signalCode!=null||p.pid==null;
  for(let i=0;i<30;i++){
    if(!leased(lease))throw new Error('Receiver reservation ended.');
    if(children.every(exited))return;
    if(i===15)for(const p of children)if(!exited(p))try{p.kill('SIGKILL');}catch(_){}
    await sleep(100);
  }
  throw new Error('Receiver did not release its device.');
}
async function releaseDiagnostic(lease){
  if(!leased(lease))return false;
  let restored=false,newPipeline=null;
  try{
    await waitDiagnosticRelease(lease);
    const device=await diagnosticDevice(lease,{restoring:true});
    if(!leased(lease))return false;
    const index=donglePipelines.indexOf(lease.pipeline);
    if(index<0)return false;
    const p=lease.pipeline;
    newPipeline=spawnDonglePipeline({...p.cfg,device:String(device)},p.label,generation);
    donglePipelines[index]=newPipeline;
  }catch(e){
    if(leased(lease)){
      const p=lease.pipeline,index=donglePipelines.indexOf(p);
      if(index>=0)donglePipelines[index]=startPlannedDongle({cfg:p.cfg,error:'RF diagnostic restoration: '+e.message},p.label,generation);
    }
  }finally{
    if(leased(lease)){
      diagnosticLease=null;broadcastDongleStatus();
      // A separate receiver failure during the measurement is recovered now;
      // do not start a competing hardware process while a test owns the USB.
      for(const p of donglePipelines)if(p!==lease.pipeline&&p.state.error)p.requestRetry();
    }
  }
  if(newPipeline){
    for(let i=0;i<30&&generation===lease.generation&&expectedRunning;i++){
      if(newPipeline.state.running&&!newPipeline.state.error){restored=true;break;}
      if(newPipeline.state.error)break;
      await sleep(500);
    }
  }
  return restored;
}
module.exports = { startSdrPipeline, stopSdrPipeline, restartSdrPipeline, getStatus, getLogs, getReceiverHealth, restartSupervisedReceiver, diagnosticCandidates, reserveDiagnostic, diagnosticDevice, waitDiagnosticRelease, releaseDiagnostic };
