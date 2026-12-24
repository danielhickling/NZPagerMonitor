import fs from 'node:fs';
import assert from 'node:assert/strict';

// Exercise the patched logic with synthetic message IDs and mock React state.
// These are source-level regression checks, not a real browser or Vite build.
const frontend = process.argv[2];
const app = fs.readFileSync(frontend + '/src/App.jsx', 'utf8');
const filter = fs.readFileSync(frontend + '/src/components/admin/FeedFilter.jsx', 'utf8');
const logic = app.slice(app.indexOf('  // Count distinct live arrivals'), app.indexOf('  // Browser notifications —'));
const init = app.slice(app.indexOf('  // ALNZ: freeze'), app.indexOf('  const [newCount'));
assert.match(init, /const feedMessages = paused \? pausedMessages : messages/);
assert.match(app, /const filteredMessages = useMemo\(\(\) => feedMessages/);
assert.match(app, /const allDisplay\s*= filteredMessages/);
assert.match(app, /<MapView messages=\{messages\}/);
assert.match(app, /onLoadMore=\{!paused &&/);
assert.match(app, /onRefresh=\{paused \? null : refreshFeed\}/);

let snapshot = null, count = 0, live = [{ id: 2 }, { id: 1 }];
const ids = {current: null};
let listener;
let authReset;
const subscribeWsMessages = fn => { listener = fn; return () => {}; };
const useEffect = (fn, deps) => {
  if (deps.length === 0) fn(); else authReset = fn;
};
const setPausedMessages = value => { snapshot = typeof value === 'function' ? value(snapshot) : value; };
const setNewCount = value => { count = typeof value === 'function' ? value(count) : value; };
const removeMessage = id => { live = live.filter(m => String(m.id) !== String(id)); };
const run = new Function('paused','messages','pendingPauseIds','setPausedMessages','setNewCount','removeMessage','useEffect','subscribeWsMessages','user',
  logic + '\nreturn {handleTogglePause, handleFeedDelete};');
const render = () => run(snapshot !== null, live, ids, setPausedMessages, setNewCount, removeMessage, useEffect, subscribeWsMessages, {});
let {handleTogglePause} = render();
handleTogglePause();
assert.deepEqual(snapshot.map(m => m.id), [2,1]);
listener({type:'message',id:3}); live = [{id:3},...live];
listener({type:'keyword_alert',id:3}); // duplicate
listener({type:'message',id:4}); live = [{id:4},...live];
listener({type:'message_location',id:2});
assert.equal(count, 2);
assert.deepEqual(snapshot.map(m => m.id), [2,1]);
let actions = render();
actions.handleFeedDelete(1);
assert.deepEqual(snapshot.map(m => m.id), [2]);
actions.handleTogglePause();
assert.equal(snapshot,null);
assert.equal(count,0);
assert.deepEqual(live.map(m => m.id), [4,3,2]);
listener({type:'message',id:5});
assert.equal(count,0);
render().handleTogglePause();
authReset();
assert.equal(snapshot,null);
assert.equal(ids.current,null);
assert.equal(count,0);
console.log('PASS: frozen feed, live-arrival count, duplicate alerts, deletion, resume and user-change reset');

const block = filter.slice(filter.indexOf('function setListField('),filter.indexOf('export default function FeedFilter()'));
const listFunc = block.slice(0,block.indexOf('// ALNZ'));
const sync = block.slice(block.indexOf('      const parsed = '),block.indexOf('\n    });'));
const update = block.slice(block.indexOf('        const next = e.target.value;'),block.indexOf('\n      }}'));
const parse = new Function(listFunc + '\nreturn setListField;')();
const syncDraft = new Function('current','items','setListField',sync);
let draft = '', items = [];
const change = new Function('e','setDraft','onChange','setListField',update);
const edit = value => {
  change({target:{value}},v=>{draft=v},v=>{items=v},parse);
  draft = syncDraft(draft,items,parse);
};
for (const value of ['1234567','1234567,','1234567, 2345678','1234567, 2345678\n','1234567, 2345678\n3456789']) {
  edit(value);
  assert.equal(draft,value);
}
assert.deepEqual(items,['1234567','2345678','3456789']);
edit('0000001,\n \n0000002,');
assert.deepEqual(items,['0000001','0000002']);
assert.equal(draft,'0000001,\n \n0000002,');
assert.equal(syncDraft(draft,['9999999'],parse),'9999999');
edit('');
assert.deepEqual(items,[]);
assert.equal(draft,'');
assert.equal((filter.match(/<CapcodeTextarea className=/g)||[]).length,4);
console.log('PASS: comma/newline entry, paste, leading zeros, external value changes, clearing, both CAPCODE modes');
