const express = require('express');
const router  = express.Router();
const fs      = require('fs');
const os      = require('os');
const path    = require('path');
const { execSync, spawn } = require('child_process');
const { version } = require('../../package.json');

const { requireAdmin, requireEditor, requirePlatformAdmin, manageUserError } = require('../services/auth');
const { startSdrPipeline, stopSdrPipeline, restartSdrPipeline, getStatus, getLogs } = require('../services/sdr');
const { listAttachedDongles } = require('../services/rtlDevices');
const { getDb, getStats, getMessageStats,
        getGroups, createGroup, updateGroup, deleteGroup, deleteAllGroups, bulkUpsertGroups,
        getAliases, upsertAlias, deleteAlias, bulkUpsertAliases,
        getHighlightRules, upsertHighlightRule, deleteHighlightRule,
        getKeywordAlerts, upsertKeywordAlert, deleteKeywordAlert,
        getVoiceChannels, getAllVoiceChannels, upsertVoiceChannel, deleteVoiceChannel,
        getVoiceChannelHidden, setVoiceChannelHidden,
        getDiscordRelays, upsertDiscordRelay, deleteDiscordRelay,
        getWebhooks, upsertWebhook, deleteWebhook,
        addAuditLog, getAuditLog,
        deleteMessage, getUserLocations, getUserById,
        createOrganization, getOrganizations, renameOrganization, deleteOrganization,
        createInvite, listInvites, revokeInvite,
        getSetting: _gs, setSetting: _ss, normCapcode, getAliasNameForCapcode } = require('../services/database');
const { resolveAliasHome } = require('../utils/aliasPlace');
const { getConfig, updateConfig, testNotification } = require('../services/notifications');
const { getSdrConfig, saveSdrConfig, getDedupConfig, saveDedupConfig,
        getNotifFilter, saveNotifFilter, getDongleConfigs, saveDongleConfigs,
        getFeedFilter, saveFeedFilter,
        getMessageNormalizations, saveMessageNormalizations } = require('../services/config');
const { getClientCount } = require('../services/websocket');
const { unregisterSource } = require('../services/deadair');
const logger = require('../utils/logger');
const { purgeAllMessages, purgeBefore } = require('../services/messageFts');
const dedup = require('../services/dedup');
const webUpdate = require('../services/webUpdateJob');
const rfDiagnostics = require('../services/rfDiagnostics');

// All admin routes require at least editor role by default
// Sensitive routes explicitly require requireAdmin/requirePlatformAdmin below
router.use(requireEditor);

// Org-tier admin (manages their own org's content/members) — role check only, the
// actual org boundary is enforced by every DB call below taking req.session.orgId.
const adminOnly = (req, res, next) =>
  req.session?.role === 'admin' ? next() : res.status(403).json({ error: 'Admin access required' });

// Platform tier (the app owner) — instance infrastructure + cross-org access.
// Re-validates the token itself (see services/auth.js), independent of the org role above.
const platformOnly = requirePlatformAdmin;

// A row a caller may write to global (org_id NULL) content: platform admin only,
// and only when explicitly requested (?global=1 or body.is_global) — everyone else
// always writes within their own org.
function effectiveOrgId(req) {
  const wantsGlobal = req.query.global === '1' || req.body?.is_global === true;
  return (req.session.isPlatformAdmin && wantsGlobal) ? null : req.session.orgId;
}

// Keep local receiver configuration stable while candidate health is verified.
router.use('/sdr', (req,res,next)=>{
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
    if(rfDiagnostics.busy() && req.path!=='/rf-diagnostics/cancel')return res.status(409).json({error:'RF diagnostic is running. Cancel or wait for reception to resume.'});
    try{if(webUpdate.busy())return res.status(409).json({error:'System maintenance is running. Wait for it to finish.'});}
    catch(_){return res.status(409).json({error:'Update journal requires recovery.'});}
  }
  next();
});

// ── SDR (instance infrastructure — the physical/decoder feed shared by every org) ──
router.post('/sdr/start',   platformOnly, (req, res) => { startSdrPipeline();   addAuditLog(req.session?.username||'admin', 'sdr.start',   null); res.json({ ok: true }); });
router.post('/sdr/stop',    platformOnly, (req, res) => { stopSdrPipeline();    addAuditLog(req.session?.username||'admin', 'sdr.stop',    null); res.json({ ok: true }); });
router.post('/sdr/restart', platformOnly, (req, res) => { restartSdrPipeline(); addAuditLog(req.session?.username||'admin', 'sdr.restart', null); res.json({ ok: true }); });
router.get('/sdr/status',   platformOnly, (_req, res) => res.json(getStatus()));
router.get('/sdr/logs',     platformOnly, (_req, res) => res.json(getLogs()));
// Aggregate and infrastructure diagnostics are platform-only. No message bodies.
router.get('/sdr/health', platformOnly, async (req,res) => {
  try {
    const hours = req.query.hours === '168' ? 168 : 24;
    const diagnostics = require('../services/receiverDiagnostics');
    const local = require('../services/sdr').getReceiverHealth();
    const remote = require('../services/clientTracker').getClients().map(c => ({
      source_id:c.id,label:c.displayName || c.id,frequency:c.freq,online:c.online,
      running:c.sdrRunning,lastMessage:c.lastMessageTs
    }));
    res.setHeader('Cache-Control','no-store');
    res.json({now:new Date().toISOString(),local,remote,history:diagnostics.getReceiverHistory(hours),
      current:diagnostics.getReceiverDiagnostics(),
      host:await require('../services/hostDiagnostics').getHostDiagnostics()});
  } catch (_) { res.status(500).json({error:'Receiver diagnostics unavailable'}); }
});
// Local RF measurements have no message payloads, and never change gain/PPM.
router.get('/sdr/rf-diagnostics', platformOnly, (_req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{res.json({job:rfDiagnostics.status(),candidates:require('../services/sdr').diagnosticCandidates(),maintenance:webUpdate.busy()});}
  catch(_){res.status(503).json({error:'RF diagnostics unavailable'});}
});
router.post('/sdr/rf-diagnostics/start',platformOnly,async(req,res)=>{
  try{
    const attached=await listAttachedDongles();
    const job=rfDiagnostics.start(req.body,attached);
    try{addAuditLog(req.session?.username||'admin','sdr.rf-diagnostic.start',job.source+' '+job.kind);}catch(_){}
    res.status(202).json({job});
  }catch(e){res.status(409).json({error:e.message});}
});
router.post('/sdr/rf-diagnostics/cancel',platformOnly,(req,res)=>{
  try{const job=rfDiagnostics.cancel();try{addAuditLog(req.session?.username||'admin','sdr.rf-diagnostic.cancel',job.id);}catch(_){}res.json({job});}
  catch(e){res.status(409).json({error:e.message});}
});
// Protocol-specific silence tracking, separate from the global source dead-air watchdog.
const protocolSupervision=require('../services/protocolSupervision');
router.get('/sdr/protocol-supervision', platformOnly, (_req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.json(protocolSupervision.snapshot());
});
router.put('/sdr/protocol-supervision', platformOnly, (req,res)=>{
  try{
    const result=protocolSupervision.setRules(req.body?.rules);
    addAuditLog(req.session?.username||'admin','sdr.protocol-supervision',String(req.body.rules.filter(r=>r.enabled).length)+' enabled rules');
    res.json(result);
  }catch(e){res.status(400).json({error:e.message});}
});
router.post('/sdr/protocol-supervision/pause', platformOnly, (req,res)=>{
  try{
    const result=protocolSupervision.setPause(req.body?.minutes);
    addAuditLog(req.session?.username||'admin','sdr.protocol-supervision.pause',String(req.body.minutes)+' minutes');
    res.json(result);
  }catch(e){res.status(400).json({error:e.message});}
});
const {fromEnv,validateRtlFm,assignmentErrors,planDongles}=require('../utils/rtlFmConfig');
function validateReceiverConfigs(dongles,env={}){
  if(!Array.isArray(dongles)||dongles.some(d=>!d||typeof d!=='object'||Array.isArray(d)))throw new Error('Invalid receiver configuration.');
  const errors=assignmentErrors(dongles);
  if(errors.length)throw new Error(errors.join(' '));
  const warnings=[];
  for(const [i,d] of dongles.entries()){
    if(d.mode==='airband')continue; // rtl_airband has a separate configuration format
    try{warnings.push(...validateRtlFm(d,env,{strict:true}).warnings.map(w=>'Receiver '+(i+1)+': '+w));}
    catch(e){throw new Error('Receiver '+(i+1)+': '+e.message);}
  }
  return warnings;
}
router.get('/sdr/config',   platformOnly, (_req, res) => res.json(getSdrConfig()));
router.post('/sdr/config', platformOnly, (req,res)=>{
  const {clearDongles,...submitted}=req.body||{};
  const cfg={...getSdrConfig(),...submitted};
  let warnings;
  try{warnings=validateRtlFm(fromEnv({...process.env,...cfg}),{},{strict:true}).warnings;}
  catch(e){return res.status(400).json({error:e.message});}
  try{
    saveSdrConfig(cfg);
    if(clearDongles===true)saveDongleConfigs(null);
    restartSdrPipeline().catch(e=>logger.error('SDR restart failed: '+e.message));
    addAuditLog(req.session?.username||'admin','sdr.config',`freq=${cfg.RTL_FM_FREQ||'?'}`);
    res.json({ok:true,warnings});
  }catch(e){res.status(500).json({error:e.message});}
});

// Turns findVoiceChannelConflicts' structured output into one readable sentence for the
// error toast — resolving channel ids/client ids to their display names so it actually
// says something actionable instead of "channel 3 conflicts with client a1b2c3".
function describeChannelConflicts(conflicts) {
  const { getVoiceChannelById } = require('../services/database');
  const { getClients } = require('../services/clientTracker');
  const clients = getClients();
  const clientLabel = id => clients.find(c => c.id === id)?.displayName || id;
  return conflicts.map(c => {
    const name = getVoiceChannelById(c.channelId)?.description || `channel ${c.channelId}`;
    if (c.duplicatedHere) return `"${name}" is assigned to more than one dongle in this save`;
    const where = c.owners.map(o => o.type === 'local' ? 'a local dongle' : `remote client "${clientLabel(o.clientId)}"`).join(', ');
    return `"${name}" is already assigned to ${where}`;
  }).join('; ');
}

// Multi-dongle configs
router.get('/sdr/dongles',  platformOnly, (_req, res) => { try{ res.json(getDongleConfigs() || []); } catch(e){ res.status(500).json({error:e.message}); }});
router.get('/sdr/detected-dongles', platformOnly, async (_req, res) => {
  try { res.json(await listAttachedDongles()); } catch(e){ res.status(500).json({error:e.message}); }
});
router.put('/sdr/dongles', platformOnly, async (req,res)=>{
  const dongles=req.body;
  let warnings;
  try{
    warnings=validateReceiverConfigs(dongles,process.env);
    if(dongles.length===1)throw new Error('Use single-receiver settings or configure at least two dongles.');
    if(dongles.length){
      const plan=planDongles(dongles,await listAttachedDongles());
      const conflicts=plan.filter(r=>r.error&&/assigned to more than one|Duplicate configured|ambiguous/.test(r.error));
      if(conflicts.length)throw new Error(conflicts.map(r=>r.error).join(' '));
      warnings.push(...plan.filter(r=>r.error).map(r=>r.error));
    }
  }catch(e){return res.status(400).json({error:e.message});}
  try{
    if(rfDiagnostics.busy()||webUpdate.busy())return res.status(409).json({error:'Wait for system maintenance or RF diagnostics to finish.'});
    const conflicts = require('../services/audioRelay').findVoiceChannelConflicts(dongles, { type: 'local' });
    if (conflicts.length > 0) {
      return res.status(409).json({ error: describeChannelConflicts(conflicts), conflicts });
    }
    saveDongleConfigs(dongles.length > 0 ? dongles : null);
    // Don't restart here — caller will restart after setting all configs
    addAuditLog(req.session?.username||'admin', 'sdr.dongles', `count=${dongles.length}`);
    require('../services/websocket').broadcast({ type: 'voice_channels_changed' });
    res.json({ ok: true, warnings });
  } catch(e){ res.status(500).json({error:e.message}); }
});

// Platform infrastructure health. Never expose payload content or notification secrets.
const systemHealth=require('../services/systemHealth');
router.get('/system/health',platformOnly,(req,res)=>{
  try{res.setHeader('Cache-Control','no-store');res.json(systemHealth.snapshot(req.session));}
  catch(_){res.status(503).json({error:'System health unavailable'});}
});
router.put('/system/health/config',platformOnly,(req,res)=>{
  try{
    const result=systemHealth.configure(req.body,req.session);
    addAuditLog(req.session.username,'health.configure',result.config.enabled?'External alerts enabled':'External alerts disabled');
    res.json(result);
  }catch(e){res.status(400).json({error:e.message});}
});
router.post('/system/health/test',platformOnly,async(req,res)=>{
  try{const result=await systemHealth.test(req.session);addAuditLog(req.session.username,'health.test',null);res.json(result);}
  catch(e){res.status(400).json({error:e.message});}
});
router.post('/system/health/integrity',platformOnly,(req,res)=>{
  try{systemHealth.requestIntegrity();addAuditLog(req.session.username,'health.integrity',null);res.status(202).json({ok:true});}
  catch(e){res.status(409).json({error:e.message});}
});

// ── System ────────────────────────────────────────────────────────────────────
router.get('/system', platformOnly, (_req, res) => {
  let disk = null;
  try {
    const df = execSync("df -k / --output=size,used,avail 2>/dev/null | tail -1", { timeout: 3000 }).toString().trim();
    const [size, used, avail] = df.split(/\s+/).map(Number);
    disk = { total: size * 1024, used: used * 1024, avail: avail * 1024 };
  } catch (_) {}

  res.json({
    uptime: process.uptime(), memory: process.memoryUsage(),
    loadAvg: os.loadavg(), freeMem: os.freemem(), totalMem: os.totalmem(),
    platform: os.platform(), arch: os.arch(), cpus: os.cpus().length,
    hostname: os.hostname(), nodeVer: process.version,
    wsClients: getClientCount(), stats: getStats(),
    mode: process.env.MODE || 'single', version,
    disk,
  });
});

// ── DB tools (operate on the shared raw message stream — platform-level) ──────
// Clear all location data (lat/lng) from messages without deleting the messages
router.delete('/map/locations', platformOnly, (req, res) => {
  try {
    const result = getDb().prepare('UPDATE messages SET lat=NULL, lng=NULL, location_approximate=0 WHERE lat IS NOT NULL OR lng IS NOT NULL OR location_approximate<>0').run();
    require('../services/websocket').broadcast({ type: 'map_locations_cleared' });
    addAuditLog(req.session?.username||'admin', 'map.clear_locations', `cleared=${result.changes}`);
    res.json({ ok: true, cleared: result.changes });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/db/purge/all', platformOnly, (req, res) => {
  try {
    const deleted = purgeAllMessages(getDb());
    dedup.clearCache();
    require('../services/websocket').broadcast({ type: 'messages_purged' });
    addAuditLog(req.session?.username||'admin', 'db.purge_all', `deleted=${deleted} live messages; archive retained`);
    res.json({ ok: true, deleted });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/db/purge', platformOnly, (req, res) => {
  const days = parseInt(req.query.days || '30', 10);
  if (isNaN(days) || days < 1) return res.status(400).json({ error: 'days must be >=1' });
  try {
    const db = getDb();
    const cutoff = db.prepare(
      "SELECT strftime('%Y-%m-%dT%H:%M:%S.000Z', datetime('now', '-' || ? || ' days')) AS cutoff"
    ).get(days).cutoff;
    if (!cutoff) return res.status(400).json({ error: 'Invalid retention period' });
    const deleted = purgeBefore(db, cutoff);
    if (deleted) {
      dedup.clearCache();
      require('../services/websocket').broadcast({ type: 'messages_purged' });
    }
    addAuditLog(req.session?.username||'admin', 'db.purge', `deleted=${deleted} days=${days}`);
    res.json({ ok: true, deleted, days });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/messages/:id', platformOnly, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id || isNaN(id)) return res.status(400).json({ error: 'Invalid id' });
  try {
    deleteMessage(id);
    dedup.clearCache();
    addAuditLog(req.session?.username||'admin', 'message.delete', `id=${id}`);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/messages/:id/regeocode', platformOnly, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id || isNaN(id)) return res.status(400).json({ error: 'Invalid id' });
  try {
    const row = getDb().prepare('SELECT message, capcode, protocol, multipart_status FROM messages WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ ok: false, reason: 'Message not found' });
    if (['partial','inferred'].includes(row.multipart_status))
      return res.json({ok:false,reason:'Unverified multipart message; location not resolved'});

    const cc = (_gs('site_settings', {}).geocodeCountry || '');
    const { parseLocation, geocodeAddress } = require('../utils/parseLocation');
    // Same soft geographic anchor as the live ingest pipeline (see services/sdr.js)
    // — without this, ambiguous settlement names default to whichever same-named
    // place happens to be first in the data file, not necessarily the right one.
    const aliasName = row.capcode ? getAliasNameForCapcode(row.capcode) : null;
    const homeHint  = aliasName ? resolveAliasHome(aliasName, cc) : null;
    const loc = parseLocation(row.message, cc, homeHint, row.protocol);
    if (loc.lat != null && loc.lng != null) {
      getDb().prepare('UPDATE messages SET lat=?, lng=?, location_approximate=0 WHERE id=?').run(loc.lat, loc.lng, id);
      require('../services/websocket').broadcast({ type: 'message_location', id, lat: loc.lat, lng: loc.lng, location_approximate: 0 });
      addAuditLog(req.session?.username||'admin', 'message.regeocode', `id=${id} type=coords`);
      return res.json({ ok: true, lat: loc.lat, lng: loc.lng, query: loc.raw });
    }
    let result = await geocodeAddress(loc.candidates || [], cc, row.message, homeHint);
    if (!result && String(cc).toLowerCase()==='nz') result=await require('../services/nzLocalAI').resolve({
      text:row.message,protocol:row.protocol,country:cc,candidates:loc.candidates,
      partial:['partial','inferred'].includes(row.multipart_status)
    });
    if (!result) return res.json({ ok: false, reason: 'No results found', query: loc.candidates?.[0] });
    const patch = require('../services/database').saveResolvedLocation(id, row.message, result);
    if (!patch) return res.status(409).json({ ok: false, reason: 'Message changed, was deleted, or already has precise coordinates' });
    require('../services/websocket').broadcast({ type: 'message_location', id, ...patch });
    addAuditLog(req.session?.username||'admin', 'message.regeocode', `id=${id} provider=${result.provider || 'unknown'}`);
    res.json({ ok: true, ...patch, query: result.query });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/db/export', platformOnly, (req, res) => {
  try {
    const aliases = new Map(getAliases(req.session.orgId).map(a=>[a.capcode,a.name]));
    const rows = getDb().prepare('SELECT m.*, c.display_name AS receiver_name FROM messages m LEFT JOIN sdr_clients c ON c.id=m.client_id ORDER BY m.id ASC').all();
    const sources = new Map(require('../services/database').getSourceOptions().map(x=>[x.id,x.label]));
    for (const row of rows) {
      row.alias = aliases.get(row.capcode) || '';
      row.receiver_name ||= sources.get(row.client_id) || row.client_id || 'Local SDR';
      row.location_precision = row.lat == null || row.lng == null ? 'unmapped' : Number(row.location_approximate)===2 ? 'ai_assisted' : row.location_approximate ? 'approximate' : 'resolved';
    }
    const headers = ['id','timestamp','capcode','alias','protocol','baud','funcbits','message','raw','client_id','receiver_name','receiver_serial','frequency','lat','lng','location_approximate','location_precision','multipart_status'];
    const csv = [headers.join(','), ...rows.map(r => headers.map(h => `"${String(r[h]??'').replace(/"/g,'""')}"`).join(','))].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="pagermonitor-${Date.now()}.csv"`);
    res.send('﻿' + csv);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/db/stats', platformOnly, (_req, res) => {
  try {
    const db = getDb();
    const total    = db.prepare('SELECT COUNT(*) as n FROM messages').get();
    const today    = db.prepare("SELECT COUNT(*) as n FROM messages WHERE date(timestamp,'localtime')=date('now','localtime')").get();
    const lastHour = db.prepare("SELECT COUNT(*) as n FROM messages WHERE timestamp >= strftime('%Y-%m-%dT%H:%M:%SZ', datetime('now','-1 hour'))").get();
    const protocols = db.prepare('SELECT protocol, COUNT(*) as n FROM messages GROUP BY protocol ORDER BY n DESC').all();
    const topCodes  = db.prepare('SELECT capcode, COUNT(*) as n FROM messages GROUP BY capcode ORDER BY n DESC LIMIT 10').all();
    const dbSize    = db.prepare("SELECT page_count*page_size as size FROM pragma_page_count(), pragma_page_size()").get();
    res.json({ total: total.n, today: today.n, lastHour: lastHour.n, protocols, topCodes, dbSize: dbSize.size, receivers: require('../services/receiverDiagnostics').getReceiverDiagnostics() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Notifications (per-org destinations/filter) ────────────────────────────────
router.get('/notifications/config', adminOnly, (req, res) => res.json(getConfig(req.session.orgId)));
router.put('/notifications/config', adminOnly, (req, res) => {
  try { updateConfig(req.session.orgId, req.body); addAuditLog(req.session?.username||'admin', 'notif.config', null, req.session.orgId); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/notifications/test/:service', adminOnly, async (req, res) => {
  try { await testNotification(req.session.orgId, req.params.service); addAuditLog(req.session?.username||'admin', 'notif.test', req.params.service, req.session.orgId); res.json({ ok: true }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

// GET/PUT /admin/notifications/filter
router.get('/notifications/filter', adminOnly, (req, res) => res.json(getNotifFilter(req.session.orgId)));
router.put('/notifications/filter', adminOnly, (req, res) => {
  try { saveNotifFilter(req.session.orgId, req.body); addAuditLog(req.session?.username||'admin', 'notif.filter', null, req.session.orgId); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Feed filter (per-org — controls what that org's live feed/history shows) ──
router.get('/feed-filter', adminOnly, (req, res) => res.json(getFeedFilter(req.session.orgId)));
router.put('/feed-filter', adminOnly, (req, res) => {
  try {
    saveFeedFilter(req.session.orgId, req.body);
    addAuditLog(req.session?.username||'admin', 'feed_filter.save', `mode=${req.body.mode}`, req.session.orgId);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Dedup (operates on the raw shared stream before any org-specific logic) ───
router.get('/dedup', platformOnly, (_req, res) => res.json(getDedupConfig()));
router.put('/dedup', platformOnly, (req, res) => {
  try { saveDedupConfig(req.body); addAuditLog(req.session?.username||'admin', 'dedup.config', `enabled=${req.body.enabled}`); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Message normalizations (decode-quality cleanup — platform-level) ──────────
router.get('/message-normalizations', platformOnly, (_req, res) => res.json(getMessageNormalizations()));
router.put('/message-normalizations', platformOnly, (req, res) => {
  try {
    saveMessageNormalizations(req.body);
    addAuditLog(req.session?.username||'admin', 'msg_norm.save', `count=${Array.isArray(req.body)?req.body.length:0}`);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Groups (org-scoped; NULL org_id = global/shared default, platform-admin only) ──
router.get('/groups', (req, res) => { try { res.json(getGroups(req.session.orgId)); } catch (e) { res.status(500).json({ error: e.message }); } });
router.post('/groups', (req, res) => {
  try {
    const { name, color, parent_id, row_color, row_sound } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });
    const id = createGroup(effectiveOrgId(req), name, color, parent_id, row_color || null, row_sound || null);
    addAuditLog(req.session?.username||'admin', 'group.create', `name=${name}`, req.session.orgId);
    res.json({ ok: true, id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/groups/:id', (req, res) => {
  try {
    const { name, color, parent_id, row_color, row_sound, is_global } = req.body;
    // Scope reassignment only happens when the caller explicitly sent is_global (platform
    // admin's edit form only includes it when the checkbox was actually toggled from the
    // group's original state) — never inferred from a routine edit of name/color/etc.
    const newScopeOrgId = (req.session.isPlatformAdmin && typeof is_global === 'boolean')
      ? (is_global ? null : req.session.orgId)
      : undefined;
    const changes = updateGroup(parseInt(req.params.id), req.session.orgId, req.session.isPlatformAdmin, name, color, parent_id, row_color || null, row_sound || null, newScopeOrgId);
    if (!changes) return res.status(404).json({ error: 'Group not found, or not yours to edit' });
    addAuditLog(req.session?.username||'admin', 'group.update', `id=${req.params.id} name=${name}`, req.session.orgId);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/groups/:id', (req, res) => {
  try {
    const changes = deleteGroup(parseInt(req.params.id), req.session.orgId, req.session.isPlatformAdmin);
    if (!changes) return res.status(404).json({ error: 'Group not found, or not yours to delete' });
    addAuditLog(req.session?.username||'admin', 'group.delete', `id=${req.params.id}`, req.session.orgId);
    res.json({ ok: true });
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});
// Deletes the caller's own org's groups by default; a platform admin passing ?global=1
// deletes the global/shared-default groups instead — same reasoning as aliases above.
router.delete('/groups', adminOnly, (req, res) => {
  try {
    const wantsGlobal = req.query.global === '1';
    if (wantsGlobal && !req.session.isPlatformAdmin) return res.status(403).json({ error: 'Only the platform admin can delete the global group library' });
    const deleted = deleteAllGroups(wantsGlobal ? null : req.session.orgId);
    addAuditLog(req.session?.username||'admin', wantsGlobal ? 'group.delete_all_global' : 'group.delete_all', `count=${deleted}`, req.session.orgId);
    res.json({ ok: true, deleted });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Group CSV export
router.get('/groups/export', (req, res) => {
  try {
    const groups = getGroups(req.session.orgId);
    const nameById = {};
    groups.forEach(g => { nameById[g.id] = g.name; });
    // id lets a paired aliases CSV's group_id column keep working across a delete-all +
    // reimport cycle: existing groups are still matched by name on import, but a genuinely
    // new group keeps this id if nothing already occupies it (see bulkUpsertGroups).
    const csv = ['id;name;color;parent_name;row_color;row_sound',
      ...groups.map(g => `"${g.id}";"${(g.name||'').replace(/"/g,'""')}";"${g.color||''}";"${(g.parent_id ? nameById[g.parent_id]||'' : '').replace(/"/g,'""')}";"${g.row_color||''}";"${g.row_sound||''}"`),
    ].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="groups.csv"');
    res.send('﻿' + csv);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Group CSV import
router.post('/groups/import', express.text({ type: 'text/csv', limit: '1mb' }), (req, res) => {
  try {
    const lines = req.body.replace(/^﻿/, '').replace(/\r/g, '').split('\n').filter(Boolean);
    const header = lines[0].toLowerCase();
    if (!header.includes('name')) return res.status(400).json({ error: 'CSV must have name column' });
    const cols = header.split(';').map(c => c.replace(/"/g,'').trim());
    const rows = []; let skipped = 0;
    for (const line of lines.slice(1)) {
      const vals = parseCsvLine(line);
      const row  = {};
      cols.forEach((c, i) => row[c] = (vals[i]||'').trim());
      if (row.name) rows.push({ id: row.id ? parseInt(row.id, 10) : null, name: row.name, color: row.color||'#4ade80', parent_name: row.parent_name||null, row_color: row.row_color||null, row_sound: row.row_sound||null });
      else skipped++;
    }
    bulkUpsertGroups(effectiveOrgId(req), rows);
    res.json({ ok: true, imported: rows.length, skipped });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Aliases (admin — with group_id support; org-scoped like groups) ───────────
// Platform-only diagnostic; absence is evaluated against the selected org's
// effective alias library, not another organization's aliases.
router.get('/aliases/unidentified', platformOnly, (req,res) => {
  try {
    const org = req.session.orgId;
    const limit = Math.max(1,Math.min(500,parseInt(req.query.limit,10)||100));
    const days = Math.max(1,Math.min(30,parseInt(req.query.days,10)||7));
    const rows = getDb().prepare(`
      SELECT m.capcode, COUNT(*) AS n, GROUP_CONCAT(DISTINCT m.protocol) AS protocols,
             MAX(m.timestamp) AS last_seen
      FROM messages m
      WHERE m.timestamp >= ? AND NOT EXISTS (
        SELECT 1 FROM aliases a WHERE a.capcode=m.capcode AND (a.org_id=? OR a.org_id IS NULL))
      GROUP BY m.capcode ORDER BY n DESC,m.capcode LIMIT ?
    `).all(new Date(Date.now()-days*86400000).toISOString(),org,limit);
    res.json({days,rows});
  } catch (e) { res.status(500).json({error:e.message}); }
});
router.get('/aliases', (req, res) => { try { res.json(getAliases(req.session.orgId)); } catch (e) { res.status(500).json({ error: e.message }); } });
router.put('/aliases/:capcode', (req, res) => {
  try {
    const { name, color, notes, group_id, row_color, row_sound } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });
    upsertAlias(effectiveOrgId(req), req.session.isPlatformAdmin, req.params.capcode, name, color, notes, group_id, row_color || null, row_sound || null);
    addAuditLog(req.session?.username||'admin', 'alias.save', `capcode=${normCapcode(req.params.capcode)} name=${name}`, req.session.orgId);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// Deletes the caller's own org's aliases by default — never the global library or another
// org's. A platform admin passing ?global=1 instead deletes the global/shared-default
// library itself (affects every org on the instance), which is why that branch re-checks
// isPlatformAdmin explicitly rather than trusting adminOnly's org-scoped role check.
router.delete('/aliases', adminOnly, (req, res) => {
  try {
    const wantsGlobal = req.query.global === '1';
    if (wantsGlobal && !req.session.isPlatformAdmin) return res.status(403).json({ error: 'Only the platform admin can delete the global alias library' });
    const info = wantsGlobal
      ? getDb().prepare('DELETE FROM aliases WHERE org_id IS NULL').run()
      : getDb().prepare('DELETE FROM aliases WHERE org_id=?').run(req.session.orgId);
    addAuditLog(req.session?.username||'admin', wantsGlobal ? 'alias.delete_all_global' : 'alias.delete_all', `count=${info.changes}`, req.session.orgId);
    res.json({ ok: true, deleted: info.changes });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/aliases/:capcode', (req, res) => {
  try {
    const changes = deleteAlias(effectiveOrgId(req), req.session.isPlatformAdmin, req.params.capcode);
    if (!changes) return res.status(404).json({ error: 'Alias not found, or not yours to delete' });
    addAuditLog(req.session?.username||'admin', 'alias.delete', `capcode=${normCapcode(req.params.capcode)}`, req.session.orgId);
    res.json({ ok: true });
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Alias CSV export
router.get('/aliases/export', (req, res) => {
  try {
    const aliases = getAliases(req.session.orgId);
    // group_name, not the raw id — an id only means anything on the instance it was
    // exported from, and re-importing it elsewhere (or after groups were recreated, which
    // reassigns ids) trips the aliases.group_id foreign key. Name is portable and matches
    // how the groups CSV already references parent_name instead of parent_id.
    const csv = ['capcode;name;color;notes;group_name;row_color;row_sound',
      ...aliases.map(a => `"${a.capcode}";"${(a.name||'').replace(/"/g,'""')}";"${a.color||''}";"${(a.notes||'').replace(/"/g,'""')}";"${(a.group_name||'').replace(/"/g,'""')}";"${a.row_color||''}";"${a.row_sound||''}"`),
    ].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="aliases.csv"');
    res.send('﻿' + csv);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Alias CSV import
router.post('/aliases/import', express.text({ type: 'text/csv', limit: '1mb' }), (req, res) => {
  try {
    const lines = req.body.replace(/^﻿/, '').replace(/\r/g, '').split('\n').filter(Boolean);
    const header = lines[0].toLowerCase();
    if (!header.includes('capcode')) return res.status(400).json({ error: 'CSV must have capcode column' });
    const cols = header.split(';').map(c => c.replace(/"/g,'').trim());
    const effOrgId = effectiveOrgId(req);

    // Resolve group_name (current export format) or a legacy raw group_id column to a group
    // actually visible in this scope; anything that doesn't resolve becomes ungrouped instead
    // of failing the whole import with a foreign-key error. Global groups are looked up first
    // so an org's own same-named group wins on collision, matching getAliases' precedence.
    const visibleGroups = getDb().prepare('SELECT id, name FROM groups WHERE org_id = ? OR org_id IS NULL ORDER BY (org_id IS NULL) DESC').all(effOrgId);
    const nameToId = {}; const validIds = new Set();
    for (const g of visibleGroups) { nameToId[g.name] = g.id; validIds.add(g.id); }

    const rows = []; let skipped = 0;
    for (const line of lines.slice(1)) {
      const vals = parseCsvLine(line);
      const row  = {};
      cols.forEach((c, i) => row[c] = (vals[i]||'').trim());
      if (!row.capcode) { skipped++; continue; }
      let group_id = null;
      if (row.group_name) group_id = nameToId[row.group_name] || null;
      else if (row.group_id) { const gid = parseInt(row.group_id, 10); if (validIds.has(gid)) group_id = gid; }
      rows.push({ capcode: row.capcode, name: row.name||row.capcode, color: row.color||'#4ade80', notes: row.notes||'', group_id, row_color: row.row_color||null, row_sound: row.row_sound||null });
    }
    bulkUpsertAliases(effOrgId, rows);
    res.json({ ok: true, imported: rows.length, skipped });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Highlight rules (org-scoped) ───────────────────────────────────────────────
router.get('/rules', (req, res) => { try { res.json(getHighlightRules(req.session.orgId)); } catch (e) { res.status(500).json({ error: e.message }); } });
router.put('/rules', (req, res) => {
  try {
    const { id } = upsertHighlightRule(req.session.orgId, req.body);
    addAuditLog(req.session?.username||'admin', 'rule.save', `name=${req.body.name}`, req.session.orgId);
    res.json({ ok: true, id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/rules/:id', (req, res) => {
  try {
    const changes = deleteHighlightRule(parseInt(req.params.id), req.session.orgId);
    if (!changes) return res.status(404).json({ error: 'Rule not found, or not yours to delete' });
    addAuditLog(req.session?.username||'admin', 'rule.delete', `id=${req.params.id}`, req.session.orgId);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Semicolon-delimited (not comma) — Excel in European locales (e.g. Slovenian) uses ','
// as the decimal separator, so it defaults to splitting CSV columns on ';' instead.
function parseCsvLine(line) {
  const result = []; let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { inQ = !inQ; } else if (c === ';' && !inQ) { result.push(cur); cur = ''; } else cur += c;
  }
  result.push(cur);
  return result;
}

// ── User live locations (org-scoped — a member's live position is personal data) ──
router.get('/user-locations', adminOnly, (req, res) => {
  try { res.json(getUserLocations(525600, req.session.isPlatformAdmin ? null : req.session.orgId)); } // all stored (up to 1 year)
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Site settings (instance-wide) ──────────────────────────────────────────────
// geocodeCountry/locale/timezone default to blank (unconfigured) rather than
// Slovenia — this repo is public and self-hosted by deployments worldwide, and a
// silent Slovenia default meant every fresh install silently activated
// Slovenia-only integrations (ARSO, NAP traffic, OpenSky aircraft bounding box).
// Same reasoning applies to the optional-feature toggles themselves — all default
// off now, opt-in rather than opt-out, on top of the geocodeCountry gate.
const SITE_SETTINGS_DEFAULTS = { siteName:'PagerMonitor', siteDescription:'Real-time pager decoder', newBadgeSeconds:10, mapDotColor:'#00ff9d', showMapButton:true, mapMaxAgeDays:30, publicMode:false, publicUrl:'', geocodeCountry:'', locale:'', timezone:'', windyApiKey:'', enableTraffic:false, enableAircraft:false, enableArsoWeather:false, enableInterventions:false };

// The externally reachable base URL, used to build links in outgoing emails (password
// reset). '' clears it. Returns the normalized URL (no trailing slash), or null if invalid —
// https only, since a reset link over plain http would expose the token in transit.
function normalizePublicUrl(v) {
  if (v == null || v === '') return '';
  if (typeof v !== 'string') return null;
  let u;
  try { u = new URL(v.trim()); } catch (_) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null;
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}

router.get('/site-settings', platformOnly, (_req, res) => {
  try { res.json(_gs('site_settings', SITE_SETTINGS_DEFAULTS)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/site-settings', platformOnly, (req, res) => {
  try {
    const cur = _gs('site_settings', SITE_SETTINGS_DEFAULTS);
    const b = req.body;
    const validTz = tz => { try { Intl.DateTimeFormat(undefined, { timeZone: tz }); return true; } catch (_) { return false; } };
    // Unlike the other fields, an invalid public URL is rejected outright rather than
    // silently kept at its old value — the admin needs to know reset links won't work.
    const publicUrl = b.publicUrl !== undefined ? normalizePublicUrl(b.publicUrl) : (cur.publicUrl || '');
    if (publicUrl === null) return res.status(400).json({ error: 'Public URL must be a full https:// address, e.g. https://pager.example.com' });
    // Merge onto the existing stored blob — only fields present in the request body
    // are validated/overwritten, so a page that only edits e.g. the feature toggles
    // doesn't clobber unrelated settings saved from another admin tab.
    const next = {
      siteName: b.siteName !== undefined ? (b.siteName || 'PagerMonitor') : cur.siteName,
      siteDescription: b.siteDescription !== undefined ? (b.siteDescription || '') : cur.siteDescription,
      newBadgeSeconds: b.newBadgeSeconds !== undefined ? Math.max(0, Math.min(300, parseInt(b.newBadgeSeconds,10)||0)) : cur.newBadgeSeconds,
      mapDotColor: b.mapDotColor !== undefined ? (b.mapDotColor || '#00ff9d') : cur.mapDotColor,
      showMapButton: b.showMapButton !== undefined ? (b.showMapButton !== false) : cur.showMapButton,
      mapMaxAgeDays: b.mapMaxAgeDays !== undefined ? Math.max(1/24, Math.min(365, parseFloat(b.mapMaxAgeDays)||30)) : cur.mapMaxAgeDays,
      publicMode: b.publicMode !== undefined ? !!b.publicMode : cur.publicMode,
      publicUrl,
      // Empty string is a valid explicit "clear it back to unconfigured" — only
      // reject genuinely invalid non-empty input by falling back to the current value.
      geocodeCountry: b.geocodeCountry !== undefined ? (b.geocodeCountry === '' || /^[a-z]{2}$/.test(b.geocodeCountry) ? b.geocodeCountry : cur.geocodeCountry) : cur.geocodeCountry,
      locale: b.locale !== undefined ? (b.locale === '' || /^[a-z]{2}-[A-Z]{2}$/.test(b.locale) ? b.locale : cur.locale) : cur.locale,
      hour12: b.hour12 !== undefined ? !!b.hour12 : cur.hour12,
      timezone: b.timezone !== undefined ? (b.timezone === '' || (typeof b.timezone === 'string' && validTz(b.timezone)) ? b.timezone : cur.timezone) : cur.timezone,
      windyApiKey: b.windyApiKey !== undefined ? (typeof b.windyApiKey === 'string' ? b.windyApiKey.trim() : '') : cur.windyApiKey,
      // Opt-in (=== true), not opt-out — these default off until an admin turns
      // them on explicitly, on top of the geocodeCountry gate.
      enableTraffic: b.enableTraffic !== undefined ? (b.enableTraffic === true) : (cur.enableTraffic === true),
      enableAircraft: b.enableAircraft !== undefined ? (b.enableAircraft === true) : (cur.enableAircraft === true),
      enableArsoWeather: b.enableArsoWeather !== undefined ? (b.enableArsoWeather === true) : (cur.enableArsoWeather === true),
      enableInterventions: b.enableInterventions !== undefined ? (b.enableInterventions === true) : (cur.enableInterventions === true),
    };
    _ss('site_settings', next);
    addAuditLog(req.session?.username||'admin', 'site.settings', `publicMode=${!!next.publicMode} publicUrl=${next.publicUrl || '-'}`);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Geo data download (SSE, instance-wide) ────────────────────────────────────
// Streams stdout/stderr from fetchStreets.js + fetchPlaces.js back to the browser.
// Uses fetch()-streaming on the frontend (not EventSource) so Bearer auth works.
router.get('/geo-data/fetch', platformOnly, (req, res) => {
  const cc = /^[a-z]{2}$/.test(req.query.cc || '') ? req.query.cc : 'si';

  res.setHeader('Content-Type',  'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection',    'keep-alive');
  res.flushHeaders();

  const send = obj => { if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(obj)}\n\n`); };

  // Keepalive — fetchStreets.js/fetchPlaces.js tile large countries (see
  // scripts/geoBounds.js), which can run far longer than a typical request; this
  // just has to keep bytes flowing so a reverse proxy's idle-connection timeout
  // doesn't cut the stream, regardless of how long the actual download takes.
  const hb = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n'); }, 20_000);

  // fetchStreets.js/fetchPlaces.js checkpoint progress to a .progress.json file after
  // every tile, so it's safe to kill and resume — but if we DIDN'T kill it here, a
  // browser disconnect (closed tab, lost connection) would leave the child running
  // in the background, and the next "Update geo data" click would spawn a second one
  // racing the first over the same progress file and Overpass quota. Kill on
  // disconnect; the next run picks up from the last completed tile.
  let currentChild = null;
  req.on('close', () => {
    clearInterval(hb);
    try { currentChild?.kill(); } catch (_) {}
  });

  const scriptsDir = require('path').join(__dirname, '../../scripts');

  function runScript(file, onDone) {
    send({ type: 'log', text: `\n▶ ${file}\n` });
    const child = spawn('node', [require('path').join(scriptsDir, file), cc], {
      cwd: require('path').join(__dirname, '../../'),
    });
    currentChild = child;
    child.stdout.on('data', d => send({ type: 'log', text: d.toString() }));
    child.stderr.on('data', d => send({ type: 'log', text: d.toString() }));
    child.on('close', code => {
      currentChild = null;
      if (code !== 0) {
        send({ type: 'error', text: `${file} exited with code ${code}` });
        clearInterval(hb);
        res.end();
      } else {
        onDone();
      }
    });
    child.on('error', err => {
      currentChild = null;
      send({ type: 'error', text: err.message });
      clearInterval(hb);
      res.end();
    });
  }

  runScript('fetchStreets.js', () => {
    runScript('fetchPlaces.js', () => {
      // The street/place indexes are lazy-loaded singletons that cache a failed
      // (empty) load forever — without this, a freshly-written data file isn't
      // picked up until the backend process restarts.
      try {
        require('../utils/streetIndex').invalidate();
        require('../utils/placeIndex').invalidate(cc);
        require('../utils/aliasPlace').invalidate();
      } catch (_) {}

      const finish = () => { send({ type: 'done' }); clearInterval(hb); res.end(); };

      // Gasilska regija (fire-brigade region) boundaries — Slovenia-only (GURS has
      // no equivalent for other countries), so only run this pair for cc=si.
      if (cc !== 'si') return finish();
      runScript('fetchObcineBoundaries.js', () => {
        runScript('dissolveGasilskeRegije.js', () => {
          try { require('../utils/gasilskeRegijeCache').invalidate(); } catch (_) {}
          finish();
        });
      });
    });
  });

  addAuditLog(req.session?.username || 'admin', 'geo.fetch', `cc=${cc}`);
});

// ── Client key (instance-wide — shared secret for every remote SDR client) ────
router.get('/client-key', platformOnly, (_req, res) => { try { res.json({ key: _gs('client_key','') }); } catch(e){ res.status(500).json({error:e.message}); }});
router.put('/client-key', platformOnly, (req, res) => {
  try {
    const { key } = req.body;
    if (!key || key.trim().length < 16) return res.status(400).json({ error: 'Key must be at least 16 characters' });
    _ss('client_key', key.trim()); res.json({ ok: true });
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ── Keyword alerts (org-scoped) ────────────────────────────────────────────────
router.get('/keyword-alerts',        (req,res) => { try{ res.json(getKeywordAlerts(req.session.orgId)); } catch(e){ res.status(500).json({error:e.message}); }});
router.put('/keyword-alerts',        (req,res) => { try{ const { id } = upsertKeywordAlert(req.session.orgId, req.body); res.json({ok:true,id}); } catch(e){ res.status(500).json({error:e.message}); }});
router.delete('/keyword-alerts/:id', (req,res) => {
  try {
    const changes = deleteKeywordAlert(parseInt(req.params.id), req.session.orgId);
    if (!changes) return res.status(404).json({ error: 'Alert not found, or not yours to delete' });
    res.json({ok:true});
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ── Voice channels — the catalog is instance-wide (tied to shared physical dongles, not
// per-org content), so managing it is platform-admin only. Each org can still opt individual
// channels out for its own users — see the /voice-channel-visibility routes further down,
// which are the ones regular org admins use. ──────────────────────────────────────────────
router.get('/voice-channels',        platformOnly, (_req,res) => { try{ res.json(getAllVoiceChannels()); } catch(e){ res.status(500).json({error:e.message}); }});
router.put('/voice-channels',        platformOnly, (req,res) => {
  try{
    const { id } = upsertVoiceChannel(req.body);
    require('../services/websocket').broadcast({ type: 'voice_channels_changed' });
    res.json({ok:true,id});
  } catch(e){ res.status(500).json({error:e.message}); }
});
router.delete('/voice-channels/:id', platformOnly, (req,res) => {
  try {
    const changes = deleteVoiceChannel(parseInt(req.params.id));
    if (!changes) return res.status(404).json({ error: 'Channel not found' });
    require('../services/websocket').broadcast({ type: 'voice_channels_changed' });
    res.json({ok:true});
  } catch(e){ res.status(500).json({error:e.message}); }
});

// Live per-channel status — listener counts, which dongle/client owns the channel, and
// when it was last confirmed transmitting. Polled by the platform-admin catalog page, so
// shows every channel regardless of which orgs have opted out of it.
router.get('/voice-channels/listeners', platformOnly, (_req, res) => {
  try {
    const audioRelay   = require('../services/audioRelay');
    const { getClients } = require('../services/clientTracker');
    const listenerCounts = audioRelay.getListenerCounts();
    const heardAt         = audioRelay.getHeardTimestamps();
    const clientLabel = (id) => getClients().find(c => c.id === id)?.displayName || id;

    const out = {};
    for (const c of getAllVoiceChannels()) {
      const owner = audioRelay.resolveChannelOwner(c.id);
      out[c.id] = {
        count: listenerCounts[c.id]?.count || 0,
        usernames: listenerCounts[c.id]?.usernames || [],
        owner: owner && {
          type: owner.type,
          label: owner.type === 'remote'
            ? clientLabel(owner.clientId) + (owner.dongleLabel ? ` - ${owner.dongleLabel}` : '')
            : (owner.dongleLabel || 'This server'),
        },
        lastHeardAt: heardAt[c.id] || null,
      };
    }
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Per-org visibility toggle — lets an org admin hide specific channels from the shared
// catalog above for their own org's users, without touching the catalog itself.
router.get('/voice-channel-visibility', adminOnly, (req, res) => {
  try { res.json({ channels: getAllVoiceChannels(), hidden: getVoiceChannelHidden(req.session.orgId) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/voice-channel-visibility/:id', adminOnly, (req, res) => {
  try {
    setVoiceChannelHidden(req.session.orgId, parseInt(req.params.id), !!req.body.hidden);
    require('../services/websocket').broadcastToOrg(req.session.orgId, { type: 'voice_channels_changed' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Discord relays (org-scoped) — streams a voice channel live into a Discord voice
// channel via a bot connection. reconcile() (lazy-required to dodge circular init) tells
// discordRelay.js to pick up the change — connect/disconnect/rejoin as needed.
router.get('/discord-relays', (req, res) => {
  try { res.json(getDiscordRelays(req.session.orgId)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/discord-relays', (req, res) => {
  try {
    const { channel_ids, bot_token, guild_id, discord_channel_id } = req.body;
    if (!Array.isArray(channel_ids) || channel_ids.length === 0 || !bot_token || !guild_id || !discord_channel_id) {
      return res.status(400).json({ error: 'channel_ids (at least one), bot_token, guild_id, and discord_channel_id are required' });
    }
    const { id } = upsertDiscordRelay(req.session.orgId, req.body);
    require('../services/discordRelay').reconcile().catch(() => {});
    res.json({ ok: true, id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/discord-relays/:id', (req, res) => {
  try {
    const changes = deleteDiscordRelay(parseInt(req.params.id), req.session.orgId);
    if (!changes) return res.status(404).json({ error: 'Relay not found, or not yours to delete' });
    require('../services/discordRelay').reconcile().catch(() => {});
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Dead air config (instance-wide) ────────────────────────────────────────────
router.get('/dead-air', platformOnly, (_req,res) => { try{ res.json(_gs('dead_air_config',{enabled:false,thresholdHours:6})); } catch(e){ res.status(500).json({error:e.message}); }});
router.put('/dead-air', platformOnly, (req,res) => {
  try {
    const { enabled, thresholdHours } = req.body;
    _ss('dead_air_config', { enabled: !!enabled, thresholdHours: Math.max(1, Math.min(168, parseInt(thresholdHours,10)||6) )});
    res.json({ ok: true });
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ── OpenSky aircraft tracking credentials (instance-wide) ──────────────────────
const openskyAircraft = require('../services/openskyAircraft');
router.get('/opensky/config', platformOnly, (_req, res) => { try{ res.json(_gs('opensky_config', { clientId:'', clientSecret:'' })); } catch(e){ res.status(500).json({error:e.message}); }});
router.put('/opensky/config', platformOnly, (req, res) => {
  try {
    const clientId     = String(req.body?.clientId || '').trim();
    const clientSecret = String(req.body?.clientSecret || '').trim();
    _ss('opensky_config', { clientId, clientSecret });
    openskyAircraft.restart();
    addAuditLog(req.session?.username||'admin', 'opensky.config', null);
    res.json({ ok: true });
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ── NAP (b2b.nap.si) traffic data credentials (instance-wide) ──────────────────
const napTraffic = require('../services/napTraffic');
router.get('/nap/config', platformOnly, (_req, res) => {
  try {
    const cfg = _gs('nap_config', { username:'', password:'' });
    res.json({ ...cfg, status: napTraffic.getStatus() });
  } catch(e){ res.status(500).json({error:e.message}); }
});
router.put('/nap/config', platformOnly, (req, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '').trim();
    _ss('nap_config', { username, password });
    napTraffic.restart();
    addAuditLog(req.session?.username||'admin', 'nap.config', null);
    res.json({ ok: true });
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ── Webhooks (org-scoped) ───────────────────────────────────────────────────────
router.get('/webhooks', adminOnly, (_req,res) => { try{ res.json(getWebhooks(_req.session.orgId)); } catch(e){ res.status(500).json({error:e.message}); }});
router.put('/webhooks', adminOnly, (req,res) => { try{ const { id } = upsertWebhook(req.session.orgId, req.body); res.json({ok:true,id}); } catch(e){ res.status(500).json({error:e.message}); }});
router.delete('/webhooks/:id', adminOnly, (req,res) => {
  try {
    const changes = deleteWebhook(parseInt(req.params.id), req.session.orgId);
    if (!changes) return res.status(404).json({ error: 'Webhook not found, or not yours to delete' });
    res.json({ok:true});
  } catch(e){ res.status(500).json({error:e.message}); }
});
router.post('/webhooks/:id/test', adminOnly, async (req,res) => {
  try {
    const hooks = getWebhooks(req.session.orgId).filter(h => h.id === parseInt(req.params.id,10));
    if (!hooks.length) return res.status(404).json({error:'Not found'});
    const { sendWebhooks } = require('../services/webhooks');
    await sendWebhooks({ type:'test', message:'PagerMonitor webhook test', timestamp: new Date().toISOString() }, req.session.orgId);
    res.json({ ok: true });
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ── Audit log (platform-wide; optional ?org_id= to focus on one org) ──────────
router.get('/audit-log', platformOnly, (req,res) => {
  try {
    const limit  = parseInt(req.query.limit || '200', 10);
    const filter = req.query.filter || ''; // e.g. "alias,group,rule"
    const orgId  = req.query.org_id ? parseInt(req.query.org_id) : null;
    let rows = getAuditLog(limit, orgId);
    if (filter) {
      const prefixes = filter.split(',').map(s => s.trim()).filter(Boolean);
      rows = rows.filter(r => prefixes.some(p => r.action.startsWith(p)));
    }
    res.json(rows);
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ── Message stats (platform-wide dashboard over the shared raw stream) ────────
router.get('/stats', platformOnly, (req,res) => {
  try{ res.json(getMessageStats(req.session.orgId)); } catch(e){ res.status(500).json({error:e.message}); }
});

// ── Organizations & invites ────────────────────────────────────────────────────
// Platform admin: create/list organizations, reassign users (see routes/auth.js
// for PUT /auth/users/:id/org).
router.get('/organizations', platformOnly, (_req, res) => {
  try { res.json(getOrganizations()); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/organizations', platformOnly, (req, res) => {
  try {
    const name = (req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name required' });
    const id = createOrganization(name, req.session.userId);
    addAuditLog(req.session.username, 'org.create', `name=${name}`);
    res.json({ ok: true, id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/organizations/:id', platformOnly, (req, res) => {
  try {
    const name = (req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name required' });
    const changes = renameOrganization(parseInt(req.params.id), name);
    if (!changes) return res.status(404).json({ error: 'Organization not found' });
    addAuditLog(req.session.username, 'org.rename', `id=${req.params.id} name=${name}`);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// PUT /admin/organization — org admin renames their own org (unlike the platform-only
// /organizations/:id above, which can target any org). No :id — always req.session.orgId,
// so an org admin can never rename anyone else's workspace.
router.put('/organization', adminOnly, (req, res) => {
  try {
    const name = (req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name required' });
    renameOrganization(req.session.orgId, name);
    addAuditLog(req.session.username, 'org.rename', `id=${req.session.orgId} name=${name}`, req.session.orgId);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/organizations/:id', platformOnly, (req, res) => {
  try {
    const changes = deleteOrganization(parseInt(req.params.id));
    if (!changes) return res.status(404).json({ error: 'Organization not found' });
    addAuditLog(req.session.username, 'org.delete', `id=${req.params.id}`);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// Invites — org-admin scoped (their own org only). An admin may invite at any of the
// three org roles, including a co-admin — it's their org to manage.
router.get('/invites', adminOnly, (req, res) => {
  try { res.json(listInvites(req.session.orgId)); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/invites', adminOnly, (req, res) => {
  try {
    const { role, expiresInDays, maxUses } = req.body || {};
    const validRoles = ['admin', 'editor', 'viewer'];
    const expiresAt = expiresInDays ? new Date(Date.now() + parseInt(expiresInDays,10) * 86400000).toISOString() : null;
    const code = createInvite({
      orgId: req.session.orgId,
      role: validRoles.includes(role) ? role : 'viewer',
      createdBy: req.session.userId,
      expiresAt,
      maxUses: parseInt(maxUses, 10) || 0,
    });
    addAuditLog(req.session.username, 'invite.create', `role=${role}`, req.session.orgId);
    res.json({ ok: true, code });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/invites/:id', adminOnly, (req, res) => {
  try {
    const changes = revokeInvite(parseInt(req.params.id), req.session.orgId);
    if (!changes) return res.status(404).json({ error: 'Invite not found, or not yours to revoke' });
    addAuditLog(req.session.username, 'invite.revoke', `id=${req.params.id}`, req.session.orgId);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── SDR Clients dashboard (instance infrastructure) ────────────────────────────
const { getClients, resetClient, getAllClientConfigs, saveClientConfig, setPendingCommand, setDisplayName, setClientColor } = require('../services/clientTracker');

router.get('/sdr-clients', platformOnly, (_req, res) => {
  try {
    const { isAudioConnected } = require('../services/audioRelay');
    res.json(getClients().map(c => ({ ...c, audioConnected: isAudioConnected(c.id) })));
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/sdr-clients/:id/name', platformOnly, (req, res) => {
  try {
    const id   = decodeURIComponent(req.params.id);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 60) : '';
    setDisplayName(id, name);
    addAuditLog(req.session?.username || 'admin', 'client.rename', `id=${id} name=${name || '(cleared)'}`);
    res.json({ ok: true });
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/sdr-clients/:id/color', platformOnly, (req, res) => {
  try {
    const id    = decodeURIComponent(req.params.id);
    const color = typeof req.body?.color === 'string' ? req.body.color.trim().slice(0, 20) : '';
    setClientColor(id, color);
    addAuditLog(req.session?.username || 'admin', 'client.color', `id=${id} color=${color || '(cleared)'}`);
    res.json({ ok: true });
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/sdr-clients/:id', platformOnly, (req, res) => {
  try {
    const id = decodeURIComponent(req.params.id);
    resetClient(id);
    unregisterSource(id);   // clear dead-air tracking for removed client
    require('../services/websocket').broadcast({ type: 'voice_channels_changed' });
    res.json({ ok: true });
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Per-client remote config
router.get('/sdr-clients/configs', platformOnly, (_req, res) => {
  try { res.json(getAllClientConfigs()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/sdr-clients/:id/config', platformOnly, (req, res) => {
  try {
    const clientId = decodeURIComponent(req.params.id);
    const dongles = Array.isArray(req.body?.dongles) ? req.body.dongles : [req.body];
    try{validateReceiverConfigs(dongles);}catch(e){return res.status(400).json({error:e.message});}
    const conflicts = require('../services/audioRelay').findVoiceChannelConflicts(dongles, { type: 'remote', clientId });
    if (conflicts.length > 0) {
      return res.status(409).json({ error: describeChannelConflicts(conflicts), conflicts });
    }
    const version = saveClientConfig(clientId, req.body);
    require('../services/websocket').broadcast({ type: 'voice_channels_changed' });
    res.json({ ok: true, version });
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /admin/clients/logs — buffered history, merged across all clients unless ?clientId=
router.get('/clients/logs', platformOnly, (req, res) => {
  try {
    const { getClientLogs, getAllClientLogs } = require('../services/audioRelay');
    const clientId = req.query.clientId;
    res.json(clientId ? getClientLogs(clientId) : getAllClientLogs());
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /admin/sdr-clients/:id/command — queue a remote command (e.g. 'update')
router.post('/sdr-clients/:id/command', platformOnly, (req, res) => {
  try {
    const { command } = req.body;
    if (!command) return res.status(400).json({ error: 'command required' });
    if (command === 'update') return res.status(409).json({ error: 'Remote client updates are disabled until the client is migrated to NZPagerMonitor and its update workflow is verified.' });
    const id = decodeURIComponent(req.params.id);
    setPendingCommand(id, command);
    addAuditLog(req.session?.username || 'admin', 'client.command', `id=${id} cmd=${command}`);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Email config (instance-wide) ───────────────────────────────────────────────
const { getEmailConfig, saveEmailConfig, testEmail } = require('../services/email');

router.get('/email/config', platformOnly, (_req, res) => {
  try {
    res.json(getEmailConfig());
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/email/config', platformOnly, (req, res) => {
  try {
    const existing = getEmailConfig();
    const cfg = { ...existing, ...req.body };
    saveEmailConfig(cfg);
    addAuditLog(req.session?.username||'admin', 'email.config', `host=${cfg.host}`);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/email/test', platformOnly, async (req, res) => {
  try {
    const { to } = req.body;
    if (!to) return res.status(400).json({ error: 'to email required' });
    await testEmail(to);
    addAuditLog(req.session?.username||'admin', 'email.test', `to=${to}`);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// ── Per-user notification prefs (org-scoped) ──────────────────────────────────
const { getAllUsersWithPrefs, getUserNotifPrefs, setUserNotifPrefs, updateUserEmail } = require('../services/database');

router.get('/user-notif-prefs', adminOnly, (req, res) => {
  try { res.json(getAllUsersWithPrefs(req.session.orgId)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/user-notif-prefs/:userId', adminOnly, (req, res) => {
  try {
    const userId = parseInt(req.params.userId);
    const denied = manageUserError(req.session, getUserById(userId));
    if (denied) return res.status(denied.status).json({ error: denied.error });
    setUserNotifPrefs(userId, req.body);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/users/:id/email', adminOnly, (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const denied = manageUserError(req.session, getUserById(id));
    if (denied) return res.status(denied.status).json({ error: denied.error });
    updateUserEmail(id, req.body.email);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Archive (instance-wide) ─────────────────────────────────────────────────────
const { archiveOldMessages, getArchiveStats } = require('../services/archive');

router.get('/archive/stats', platformOnly, (_req, res) => {
  try { res.json(getArchiveStats()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/archive/config', platformOnly, (_req, res) => {
  try { res.json(_gs('archive_config', { enabled: false, afterDays: 30 })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/archive/config', platformOnly, (req, res) => {
  try {
    const { enabled, afterDays } = req.body;
    _ss('archive_config', {
      enabled:    !!enabled,
      afterDays:  Math.max(1, Math.min(3650, parseInt(afterDays, 10) || 30)),
    });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/archive/run', platformOnly, (req, res) => {
  try {
    const cfg   = _gs('archive_config', { enabled: false, afterDays: 30 });
    const days  = parseInt(req.body.days, 10) || cfg.afterDays || 30;
    const count = archiveOldMessages(days);
    res.json({ ok: true, archived: count, days });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── AI Geocode (instance-wide) ──────────────────────────────────────────────────
const aiGeocode = require('../utils/aiGeocode');
const nzLocalAI = require('../services/nzLocalAI');
const isNZGeocode = () => String(_gs('site_settings', {}).geocodeCountry || '').toLowerCase() === 'nz';

router.get('/ai-geocode/nz-local', platformOnly, async (_req,res)=>{
  if(!isNZGeocode())return res.status(409).json({error:'Set geocoding country to New Zealand first'});
  try {
    res.json({config:nzLocalAI.config(),models:nzLocalAI.MODELS,status:await nzLocalAI.check(),metrics:nzLocalAI.snapshot()});
  } catch (_) { res.status(500).json({error:'Could not load local AI settings'}); }
});
// Aggregate in-memory diagnostics only; no model request, address or prompt.
router.get('/ai-geocode/nz-local/metrics', platformOnly, (_req,res)=>{
  if(!isNZGeocode())return res.status(409).json({error:'Set geocoding country to New Zealand first'});
  res.set('Cache-Control','no-store');
  res.json(nzLocalAI.snapshot());
});
router.put('/ai-geocode/nz-local', platformOnly, async (req,res)=>{
  if(!isNZGeocode())return res.status(409).json({error:'Set geocoding country to New Zealand first'});
  const {enabled,model}=req.body||{};
  if(typeof enabled!=='boolean'||!nzLocalAI.MODELS.includes(model))
    return res.status(400).json({error:'Invalid local AI configuration'});
  try {
    if(enabled){
      if(require('../services/webUpdateJob').busy())return res.status(409).json({error:'Wait until maintenance finishes'});
      const status=await nzLocalAI.check();
      if(!status.connected||!status.installed.includes(model))return res.status(409).json({error:'Install the selected local model first'});
      if(!isNZGeocode())return res.status(409).json({error:'Geocoding country changed'});
    }
    const config=nzLocalAI.configure({enabled,model});
    addAuditLog(req.session?.username||'admin','local_ai.config',`enabled=${enabled} model=${model}`);
    res.json({ok:true,config});
  } catch (_) { res.status(500).json({error:'Could not save local AI settings'}); }
});
router.post('/ai-geocode/nz-local/test', platformOnly, async (_req,res)=>{
  if(!isNZGeocode())return res.status(409).json({error:'Set geocoding country to New Zealand first'});
  try { res.json(await nzLocalAI.test()); }
  catch (_) { res.status(500).json({error:'Local AI test failed'}); }
});

router.get('/ai-geocode/config', platformOnly, (_req, res) => {
  try {
    const cfg = aiGeocode.getConfig();
    // Never send key values to the frontend — send only whether they are set and from where
    res.json({
      geocodeCountry:  _gs('site_settings', {}).geocodeCountry || '',
      provider:        cfg.provider,
      groqKeySaved:    !!cfg.groqKey,
      groqKeySource:   process.env.GROQ_API_KEY   ? 'env' : (cfg.groqKey   ? 'db' : 'none'),
      groqModel:       cfg.groqModel,
      openaiKeySaved:  !!cfg.openaiKey,
      openaiKeySource: process.env.OPENAI_API_KEY ? 'env' : (cfg.openaiKey ? 'db' : 'none'),
      openaiModel:     cfg.openaiModel,
      ollamaUrl:       cfg.ollamaUrl,
      ollamaModel:     cfg.ollamaModel,
      geocoder:        cfg.geocoder,
      hereKeySaved:    !!cfg.hereKey,
      hereKeySource:   process.env.HERE_API_KEY   ? 'env' : (cfg.hereKey   ? 'db' : 'none'),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/ai-geocode/config', platformOnly, (req, res) => {
  try {
    aiGeocode.saveConfig(req.body);
    addAuditLog(req.session?.username || 'admin', 'ai_geocode.config', `provider=${req.body.provider}`);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/ai-geocode/status', platformOnly, async (_req, res) => {
  if(isNZGeocode())return res.json({provider:'none',nzOffline:true});
  try { res.json(await aiGeocode.checkStatus()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/ai-geocode/test', platformOnly, async (req, res) => {
  if(isNZGeocode())return res.status(409).json({error:'Use the NZ local AI synthetic test'});
  try {
    const text = (req.body.text || '').trim();
    if (!text) return res.status(400).json({ error: 'text is required' });
    const extracted = await aiGeocode.extractAddress(text);
    res.json({ ok: !!extracted?.street, extracted: extracted || null });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Private MPDS reference (platform admin only; never included in feed payloads) ──
const mpdsReference = require('../services/mpdsReference');
router.use('/mpds-reference', platformOnly, (req,res,next)=>{
  res.setHeader('Cache-Control','no-store, private');
  if(!isNZGeocode())return res.status(409).json({error:'Set geocoding country to New Zealand first'});
  next();
});
router.get('/mpds-reference', (req,res)=>{
  try{
    const reference=mpdsReference.get();
    if(req.query.revision===reference.revision)return res.json({notModified:true});
    res.json(reference);
  }catch(_){res.status(500).json({error:'Could not read MPDS reference'});}
});
router.put('/mpds-reference', (req,res)=>{
  try{
    const r=mpdsReference.setEnabled(req.body?.enabled);
    addAuditLog(req.session?.username||'admin','mpds_reference.enabled',String(r.enabled));
    res.json({ok:true,revision:r.revision});
  }catch(e){res.status(400).json({error:e.message});}
});
router.post('/mpds-reference/import', (req,res)=>{
  try{
    const r=mpdsReference.importReference(req.body);
    addAuditLog(req.session?.username||'admin','mpds_reference.import',`entries=${r.entries.length}`);
    res.json({ok:true,revision:r.revision,count:r.entries.length});
  }catch(e){res.status(400).json({error:e.message});}
});
router.post('/mpds-reference/file', (req,res)=>{
  try{
    const {reference:r,excluded}=mpdsReference.importFile(req.body);
    addAuditLog(req.session?.username||'admin','mpds_reference.file_import',`entries=${r.entries.length} suffixes=${r.suffixes.length}`);
    res.json({ok:true,revision:r.revision,count:r.entries.length,suffixCount:r.suffixes.length,
      excludedCount:excluded.length,excluded:excluded.slice(0,100),enabled:r.enabled});
  }catch(e){res.status(400).json({error:e.message});}
});
router.post('/mpds-reference/community-preview', (req,res)=>{
  try{
    const parsed=mpdsReference.parseCommunity(req.body?.text);
    res.json({count:parsed.entries.length,suffixCount:parsed.suffixes.length,
      excludedCount:parsed.excluded.length,excluded:parsed.excluded.slice(0,100)});
  }catch(e){res.status(400).json({error:e.message});}
});
router.post('/mpds-reference/community-import', (req,res)=>{
  try{
    const {reference:r,excluded}=mpdsReference.importCommunity(req.body);
    addAuditLog(req.session?.username||'admin','mpds_reference.community_import',`entries=${r.entries.length} suffixes=${r.suffixes.length}`);
    res.json({ok:true,revision:r.revision,count:r.entries.length,suffixCount:r.suffixes.length,excludedCount:excluded.length});
  }catch(e){res.status(400).json({error:e.message});}
});
router.delete('/mpds-reference', (req,res)=>{
  try{
    if(req.body?.confirm!==true)return res.status(400).json({error:'Confirm removal of the local reference'});
    const r=mpdsReference.removeReference();
    addAuditLog(req.session?.username||'admin','mpds_reference.remove',null);
    res.json({ok:true,revision:r.revision});
  }catch(_){res.status(500).json({error:'Could not remove MPDS reference'});}
});

// ── System Update (instance-wide) ──────────────────────────────────────────────
const ROOT_DIR      = path.join(__dirname, '../../..');
const nzUpdate = require('../services/nzUpdate');

function detectUpdateEnvironment() {
  const dockerEnv = process.env.PM_UPDATE_MODE || '';
  if (dockerEnv === 'docker') {
    return {
      mode: 'docker',
      supported: false,
      reason: 'The web updater is only supported for host/systemd installs. Docker updates require a separately reviewed NZ deployment; do not use the upstream updater.',
      commands: [],
    };
  }

  try {
    if (fs.existsSync('/.dockerenv')) {
      return {
        mode: 'docker',
        supported: false,
        reason: 'The web updater is only supported for host/systemd installs. Docker updates require a separately reviewed NZ deployment; do not use the upstream updater.',
        commands: [],
      };
    }
  } catch (_) {}

  try {
    const cgroup = fs.readFileSync('/proc/1/cgroup', 'utf8');
    if (/(^|\/)(docker|containerd|kubepods)(\/|$)/m.test(cgroup)) {
      return {
        mode: 'docker',
        supported: false,
        reason: 'The web updater is only supported for host/systemd installs. Docker updates require a separately reviewed NZ deployment; do not use the upstream updater.',
        commands: [],
      };
    }
  } catch (_) {}

  return {
    mode: 'host',
    supported: true,
    reason: null,
    commands: [],
  };
}

async function nzHostUpdateStatus() {
  const info = await nzUpdate.getUpdateStatus(ROOT_DIR, detectUpdateEnvironment());
  const running = nzUpdate.installed.gitHash;
  if (running && info.localCommits && running !== info.localCommits) {
    const staged=info.localCommits, job=webUpdate.status();
    info.restartRetryAvailable=!!(info.updateEnv.supported&&info.ready&&
      require('../services/updateJobState').restartFailed(job)&&job.sha===staged);
    info.stagedSha=staged;
    info.updateEnv = { ...info.updateEnv, supported: false,
      reason: info.restartRetryAvailable?'Staged application is not yet running. Retry its service restart below.':
        'Source on disk differs from the running service. Check service status before updating again.' };
    info.updateAvailable = false;
    info.pendingRestart = true;
    info.localCommits = running;
    info.localHash = running.slice(0, 7);
    info.nzBuild = nzUpdate.installed.nzBuild;
    info.localDate = null;
  }
  return info;
}
// Local, read-only system and managed dependency inventory.
router.get('/update/dependencies', platformOnly, async (_req,res) => {
  try {
    res.setHeader('Cache-Control','no-store');
    res.json(await require('../services/dependencyInventory').getDependencyInventory());
  } catch (_) { res.status(500).json({error:'Dependency inventory unavailable'}); }
});

// GET /admin/update/status — authenticated, server-side Git check.
router.get('/update/status', platformOnly, async (_req, res) => {
  try {
    const info = await nzHostUpdateStatus();
    // Only the System Update page requests notes. The ordinary status-bar
    // version check and the update preflight do not contact the raw host.
    const changelog=_req.query?.changelog==='1'?await require('../services/updateChangelog').getChangelog(ROOT_DIR,info):undefined;
    res.setHeader('Cache-Control','no-store');
    res.json({ version, ...info, changelog, updating: webUpdate.busy() });
  } catch (_) { res.status(500).json({error:'Update status unavailable; review maintenance journal.'}); }
});

// Durable server-side jobs; closing the browser cannot interrupt maintenance.
router.get('/update/job', platformOnly, (_req,res)=>{
  try{
    res.setHeader('Cache-Control','no-store');
    const host=detectUpdateEnvironment(), runtime=require('../services/dependencyRuntime').runtimeStatus();
    res.json({job:webUpdate.status(),runtime,dependencySupported:host.mode==='host'&&process.platform==='linux'&&
      ['arm64','x64'].includes(process.arch)&&process.getuid?.()!==0&&process.env.DISABLE_SDR!=='true',
      runningSha:nzUpdate.installed.gitHash});
  }catch(_){res.status(500).json({error:'Update journal unavailable; maintenance is blocked until recovered.'});}
});
router.post('/update/job', platformOnly, async (req,res)=>{
  try {
    if(webUpdate.busy()||rfDiagnostics.busy())return res.status(409).json({error:'An update or receiver diagnostic is already running.'});
    const {action,sha,withDependencies}=req.body||{};
    if(!['application','dependencies','rollback'].includes(action)||
      (action==='application'&&(!nzUpdate.SHA.test(sha||'')||typeof withDependencies!=='boolean')))
      return res.status(400).json({error:'Invalid update request.'});
    if(detectUpdateEnvironment().mode!=='host'||process.platform!=='linux'||process.getuid?.()===0)
      return res.status(409).json({error:'Native non-root systemd installation required.'});
    let expected;
    if(action==='application'){
      const info=await nzHostUpdateStatus();
      if(!info.updateEnv.supported||!info.updateAvailable||info.remoteInfo?.sha!==sha)
        return res.status(409).json({error:info.updateEnv.reason||info.remoteError||'No matching NZ update. Refresh and retry.'});
      expected=sha;
    }else{
      if(!['arm64','x64'].includes(process.arch)||process.env.DISABLE_SDR==='true')
        return res.status(409).json({error:'Local receiver maintenance requires enabled SDR on native arm64/amd64.'});
      const info=await nzUpdate.inspectCheckout(ROOT_DIR);
      expected=nzUpdate.installed.gitHash;
      if(!info.ready||!expected||info.localCommits!==expected)return res.status(409).json({error:info.reason||'Running application differs from the checkout.'});
    }
    // Store creation repeats the busy check synchronously after async preflight.
    if(rfDiagnostics.busy())return res.status(409).json({error:'Wait for the receiver diagnostic to finish.'});
    const job=webUpdate.start(action,expected,action==='application'&&withDependencies);
    try{addAuditLog(req.session?.username||'admin','system.update',action+' queued: '+job.id);}catch(_){}
    res.status(202).json({job});
  }catch(e){res.status(409).json({error:e.message});}
});
// Only retry the exact previously staged application commit and existing
// scoped service restart. Never accept a user-supplied command or target SHA.
router.post('/update/restart',platformOnly,async(req,res)=>{
  try{
    if(webUpdate.busy()||rfDiagnostics.busy())return res.status(409).json({error:'An update or receiver diagnostic is already running.'});
    if(detectUpdateEnvironment().mode!=='host'||process.platform!=='linux'||process.getuid?.()===0)
      return res.status(409).json({error:'Native non-root systemd installation required.'});
    const info=await nzHostUpdateStatus();
    if(!info.restartRetryAvailable||!nzUpdate.SHA.test(info.stagedSha||''))
      return res.status(409).json({error:'No verified staged application restart is available.'});
    if(rfDiagnostics.busy())return res.status(409).json({error:'Wait for the receiver diagnostic to finish.'});
    const job=webUpdate.retryRestart(info.stagedSha);
    try{addAuditLog(req.session?.username||'admin','system.update','Staged restart retried: '+job.id);}catch(_){}
    res.status(202).json({job});
  }catch(e){res.status(409).json({error:e.message});}
});
router.post('/update',platformOnly,(_req,res)=>res.status(409).json({error:'Refresh the browser to use the new persistent update controls.'}));

module.exports = router;
