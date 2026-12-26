'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {parseChangelog,selectChanges,readResponse,readRemote,getChangelog,NOTES_PATH}=require('../../backend/src/services/updateChangelog');
const installed='20261226-017',latest='20261226-019',localSha='a'.repeat(40),head='b'.repeat(40);
const fixture='# NZ releases\n\n## '+latest+'\n- New feature\n  continued line.\n- Fixed update\n\n## 20261226-018\n- Health dashboard\n\n## '+installed+'\n- Supervision\n';
test('candidate shows all skipped releases, latest first; known and unknown baseline cases',()=>{
  const entries=parseChangelog(fixture);
  assert.deepEqual(entries[0].changes,['New feature continued line.','Fixed update']);
  const selected=selectChanges(entries,installed,latest);
  assert.deepEqual(selected.releases.map(r=>r.build),[latest,'20261226-018']);
  assert.equal(selected.status,'available');
  assert.equal(selectChanges(entries,latest,latest).status,'same_build');
  assert.equal(selectChanges(entries,'20261224-010',latest).status,'baseline_unknown');
  assert.deepEqual(selectChanges(entries,'20261224-010',latest).releases.map(x=>x.build),[latest]);
  assert.throws(()=>selectChanges(entries,installed,'20261226-020'),/metadata mismatch/);
  assert.throws(()=>parseChangelog(fixture+'\n## '+latest+'\n- Duplicate\n'),/Out-of-order/);
  assert.throws(()=>parseChangelog('not release notes'),/complete/);
});
test('code never runs on changelog content; bounded preview and byte limits',()=>{
  const malicious='<img src=x onerror=alert(1)>';
  const p=parseChangelog('## '+latest+'\n- '+malicious+'\n');
  assert.equal(p[0].changes[0],malicious);
  const panel=fs.readFileSync(path.resolve(__dirname,'../../frontend/src/components/admin/UpdatePanel.jsx'),'utf8');
  assert.match(panel,/\{line\}<\/li>/);
  assert.doesNotMatch(panel,/dangerouslySetInnerHTML/);
  const big=parseChangelog('## '+latest+'\n- '+'a'.repeat(2000)+'\n');
  assert.equal(big[0].changes[0].length,1200);
  assert.equal(big[0].truncated,true);
  assert.throws(()=>parseChangelog('x'.repeat(300000)),/size/);
});
test('remote source is fixed to canonical public repository, exact commit and two known files',async()=>{
  const seen=[];
  const fake=async(url,opts)=>{
    seen.push(url);assert.equal(opts.redirect,'error');assert.ok(opts.signal);
    return new Response(url.endsWith('/NZ_BUILD')?latest+'\n':fixture);
  };
  const r=await readRemote(head,fake);
  assert.equal(r.build,latest);
  assert.deepEqual(seen.sort(),[
    'https://raw.githubusercontent.com/danielhickling/NZPagerMonitor/'+head+'/NZ_BUILD',
    'https://raw.githubusercontent.com/danielhickling/NZPagerMonitor/'+head+'/'+NOTES_PATH
  ].sort());
  await assert.rejects(readRemote('main',fake),/Invalid commit/);
  await assert.rejects(readRemote(head,async url=>new Response(url.endsWith('NZ_BUILD')?'20261226-020':fixture)),/metadata mismatch/);
  await assert.rejects(readResponse('https://example.invalid',10,async()=>new Response('0123456789 extra')),/large/);
  await assert.rejects(readResponse('https://example.invalid',10,async()=>new Response('gone',{status:404})),/unavailable/);
});
test('remote notes are optional; current/unknown/unavailable preserve installed notes and update status',async()=>{
  const local=async(root,sha)=>{assert.equal(sha,localSha);return parseChangelog(fixture).slice(2);};
  const remote=async sha=>{assert.equal(sha,head);return {build:latest,entries:parseChangelog(fixture)};};
  const info={nzBuild:installed,localCommits:localSha,remoteInfo:{sha:head},updateAvailable:true};
  const view=await getChangelog('.',info,{local,remote});
  assert.equal(view.installed.build,installed);assert.equal(view.latestBuild,latest);assert.equal(view.releases.length,2);
  const bad=await getChangelog('.',info,{local,remote:async()=>{throw Error('secret');}});
  assert.equal(bad.status,'unavailable');assert.equal(bad.installed.build,installed);assert.equal(info.updateAvailable,true);
  assert.doesNotMatch(JSON.stringify(bad),/secret/);
  const current=await getChangelog('.',{...info,remoteInfo:{sha:localSha}},{local,remote:async()=>assert.fail('Remote fetch unnecessary')});
  assert.equal(current.status,'current');
});
test('repository release history matches NZ_BUILD and includes current release',()=>{
  const root=path.resolve(__dirname,'../..');
  const build=fs.readFileSync(path.join(root,'NZ_BUILD'),'utf8').trim();
  const notes=parseChangelog(fs.readFileSync(path.join(root,NOTES_PATH),'utf8'));
  assert.equal(notes[0].build,build);
});
