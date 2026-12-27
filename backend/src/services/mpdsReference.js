'use strict';
// Local, explicitly authorised reference data. No clinical interpretation is
// shipped with the application; no model inference and no ingest/export changes.
const { randomUUID } = require('node:crypto');
const KEY = 'nz_mpds_reference';
const COLUMNS = ['code', 'protocol_label', 'level_label', 'determinant_label', 'suffix_label'];
const MAX_CSV_BYTES = 512 * 1024, MAX_ROWS = 5000;
const CTRL = /[\x00-\x1f\x7f\uFFFD]/;
const EMPTY = Object.freeze({enabled:false, revision:'empty', version:'', source:'', importedAt:null, kind:'private', entries:[], suffixes:[], blockedCodes:[]});

function normalizeCode(value) {
  if (typeof value !== 'string' || value.length>16 || CTRL.test(value)) return null;
  const m = /^(\d{1,2})([A-EO])(\d{2})([A-Z]{0,4})$/i.exec(value.trim());
  if (!m || Number(m[1]) < 1) return null;
  return m[1].padStart(2,'0') + m[2].toUpperCase() + m[3] + m[4].toUpperCase();
}
function normalizeDispatchCode(value) {
  const mpds=normalizeCode(value);
  if(mpds)return mpds;
  if(typeof value!=='string'||value.length>16||CTRL.test(value))return null;
  const code=value.trim().toUpperCase();
  return /^(?:RESP[1-9]|RESPA[A-Z]{0,4}|ECP[1-9]|HCP0[1-9])$/.test(code)?code:null;
}
function field(value, max, required=false) {
  if(typeof value !== 'string' || value.length > max || CTRL.test(value)) throw Error('Invalid reference field');
  value=value.trim();
  if(required && !value) throw Error('Required reference field is empty');
  return value;
}

// CSV is deliberately single-line per record: quoted commas and double quotes
// are supported, but embedded line breaks, control codes and malformed quotes
// are invalid. Validate the entire file before replacing the active reference.
function csvLine(line) {
  const fields=[];
  let pos=0;
  while(true) {
    let value='';
    if(line[pos]==='"') {
      pos++;
      let closed=false;
      while(pos<line.length) {
        const c=line[pos++];
        if(c==='"') {
          if(line[pos]==='"') {value+='"'; pos++;}
          else {closed=true;break;}
        } else value+=c;
      }
      if(!closed || (pos<line.length && line[pos]!==',')) throw Error('Invalid quoted CSV field');
    } else {
      const start=pos;
      while(pos<line.length && line[pos]!==',') pos++;
      value=line.slice(start,pos);
      if(value.includes('"')) throw Error('Invalid CSV quote');
    }
    fields.push(value);
    if(fields.length>COLUMNS.length) throw Error('Too many CSV fields');
    if(pos===line.length) return fields;
    pos++;
  }
}
function normalizeEntry(row) {
  const code=normalizeDispatchCode(row?.code);
  if(!code)throw Error('Invalid determinant code');
  const clean={code};
  for(const k of COLUMNS.slice(1)) clean[k]=field(row[k],180);
  if(!clean.protocol_label && !clean.level_label && !clean.determinant_label && !clean.suffix_label)
    throw Error('At least one reference description is required');
  if((!normalizeCode(code)||!/[A-Z]$/.test(code)) && clean.suffix_label) throw Error('Suffix description without a suffix');
  if(!normalizeCode(code)&&clean.level_label)throw Error('Local response code has no MPDS level');
  return clean;
}
function parseCsv(csv) {
  if(typeof csv!=='string' || !csv.trim() || Buffer.byteLength(csv,'utf8')>MAX_CSV_BYTES)
    throw Error('Provide a CSV file no larger than 512 KiB');
  const text=csv.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  if(/[\x00-\x09\x0b-\x1f\x7f\uFFFD]/.test(text))throw Error('CSV contains unsupported control characters');
  const lines=text.split('\n');
  if(lines.length>MAX_ROWS+2) throw Error('Reference exceeds 5,000 entries');
  let headers;
  try{headers=csvLine(lines.shift()).map(h=>h.trim().toLowerCase());}
  catch(_){throw Error('Invalid CSV header');}
  if(headers.length!==COLUMNS.length || !COLUMNS.every(h=>headers.includes(h)))
    throw Error('CSV requires exactly these columns: '+COLUMNS.join(', '));
  const entries=[], seen=new Set();
  for(let i=0;i<lines.length;i++){
    if(!lines[i].trim())continue;
    try {
      const values=csvLine(lines[i]);
      if(values.length!==headers.length) throw Error('Wrong column count');
      const entry=normalizeEntry(Object.fromEntries(headers.map((h,j)=>[h,values[j]])));
      if(seen.has(entry.code)) throw Error('Duplicate determinant code (including leading-zero equivalents)');
      seen.add(entry.code);entries.push(entry);
    }catch(e){throw Error('CSV row '+(i+2)+': '+e.message);}
  }
  if(!entries.length || entries.length>MAX_ROWS) throw Error('CSV must contain 1–5,000 entries');
  return entries;
}
function normalizeSuffix(row){
  if(!/^\d{2}$/.test(row?.protocol)||row.protocol==='00'||! /^[A-Z]{1,4}$/.test(row?.suffix))
    throw Error('Invalid protocol suffix');
  return {protocol:row.protocol,suffix:row.suffix,label:field(row.label,180,true)};
}

// Parse only copied wiki source with named sections and literal <pre> blocks.
// No web requests, HTML execution or source retention. An unclear or duplicate
// key is excluded entirely (including when one of its occurrences is unclear).
function parseCommunity(input){
  if(typeof input!=='string'||Buffer.byteLength(input,'utf8')>MAX_CSV_BYTES||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uFFFD]/.test(input))throw Error('Provide clean wiki source text (up to 512 KiB)');
  const lines=input.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/(<\/?pre>)/gi,'\n$1\n').split('\n');
  if(lines.length>15000)throw Error('Too many source lines');
  const entries=new Map(),suffixes=new Map(),excluded=[];
  const seen=new Set(),ambiguous=new Set();
  const reject=(key,line,reason)=>{excluded.push({key,line,reason});};
  function add(map,key,row,line){
    const id=(map===entries?'code:':'suffix:')+key;
    if(seen.has(id)){
      map.delete(key);ambiguous.add(id);reject(key,line,'Duplicate key; all occurrences excluded');return;
    }
    seen.add(id);
    if(!row){reject(key,line,'Unclear or unsupported description');return;}
    if(!ambiguous.has(id))map.set(key,row);
  }
  const good=s=>!!s&&s.length<=180&&!/[?<>\[\]{}|=]|\b(?:unknown meaning|uncertain)\b/i.test(s);
  // Angle brackets immediately before/after digits are common comparisons,
  // not markup. Keep those only, reject all other angle-bracket text.
  const goodLabel=s=>good(s.replace(/[<>](?=\s*\d)/g,''));
  let heading='',within=false,rows=[];
  function finish(){
    if(!rows.length)return;
    const protocols=new Set(rows.map(r=>normalizeCode(r.code)?.slice(0,2)).filter(Boolean));
    const protocol=protocols.size===1?[...protocols][0]:null;
    for(const r of rows){
      if(r.suffix){
        if(!protocol||!goodLabel(r.label)){if(protocol)add(suffixes,protocol+':'+r.suffix,null,r.line);else reject(r.suffix,r.line,'No unique protocol in section');continue;}
        const key=protocol+':'+r.suffix;
        add(suffixes,key,{protocol,suffix:r.suffix,label:r.label},r.line);
        continue;
      }
      const code=normalizeDispatchCode(r.code);
      if(!code){reject(r.code,r.line,'Unsupported code format');continue;}
      const isMpds=!!normalizeCode(code);
      const label=isMpds?heading:code.match(/^(RESPA|RESP|ECP|HCP)/)[0];
      const valid=goodLabel(r.label)&&goodLabel(label)&&(!isMpds||protocol===code.slice(0,2));
      const levelLabel=isMpds?({A:'Alpha',B:'Bravo',C:'Charlie',D:'Delta',E:'Echo',O:'Omega'}[code[2]]||''):'';
      add(entries,code,valid?{code,protocol_label:label,level_label:levelLabel,determinant_label:r.label,suffix_label:''}:null,r.line);
    }
    rows=[];
  }
  for(let i=0;i<lines.length;i++){
    const raw=lines[i].trim();
    const h=/^={2,6}\s*(.*?)\s*={2,6}$/.exec(raw);
    if(h){if(within)throw Error('Unclosed preformatted section at line '+(i+1));finish();heading=h[1];continue;}
    if(/^<pre>$/i.test(raw)){if(within)throw Error('Nested preformatted section');within=true;continue;}
    if(/^<\/pre>$/i.test(raw)){if(!within)throw Error('Unexpected section ending');within=false;finish();continue;}
    if(!within||!heading||!raw||/^suffix(?:es)?\s*:?$/i.test(raw))continue;
    const suff=/^([A-Z]{1,4})\s*=\s*(.*)$/.exec(raw);
    if(suff){rows.push({suffix:suff[1],label:suff[2].trim().replace(/\t+/g,' '),line:i+1});continue;}
    const row=/^([A-Z0-9]+)(?:\s+(.+))?$/i.exec(raw);
    if(row){rows.push({code:row[1],label:(row[2]||'').trim().replace(/\t+/g,' '),line:i+1});continue;}
    reject('',i+1,'Unsupported source line');
  }
  if(within)throw Error('Unclosed preformatted section');
  if(entries.size+suffixes.size>MAX_ROWS||seen.size>MAX_ROWS)throw Error('Reference exceeds 5,000 entries');
  const keys=new Set([...entries.keys()].map(normalizeCode).filter(Boolean).map(c=>c.slice(0,2)));
  const acceptedSuffixes=[...suffixes.values()].filter(s=>keys.has(s.protocol)).map(normalizeSuffix);
  const blockedCodes=[...new Set(excluded.map(e=>normalizeDispatchCode(e.key)).filter(c=>c&&!entries.has(c)))];
  return {entries:[...entries.values()].map(normalizeEntry),suffixes:acceptedSuffixes,blockedCodes,excluded};
}

function validateStored(raw) {
  if(!raw || typeof raw!=='object')return {...EMPTY,entries:[]};
  try{
    if(typeof raw.enabled!=='boolean' || typeof raw.revision!=='string' ||
      !/^(?:empty|[0-9a-f-]{36})$/i.test(raw.revision) ||
      !Array.isArray(raw.entries) || raw.entries.length>MAX_ROWS)return {...EMPTY,entries:[]};
    const entries=raw.entries.map(normalizeEntry);
    const kind=raw.kind===undefined?'private':raw.kind;
    if(!['private','community'].includes(kind))throw Error('Invalid reference kind');
    const suffixes=raw.suffixes===undefined?[]:raw.suffixes;
    if(!Array.isArray(suffixes)||entries.length+suffixes.length>MAX_ROWS||kind==='private'&&suffixes.length)throw Error('Invalid suffix list');
    const cleanSuffixes=suffixes.map(normalizeSuffix);
    const blockedCodes=raw.blockedCodes===undefined?[]:raw.blockedCodes;
    if(!Array.isArray(blockedCodes)||blockedCodes.length>MAX_ROWS||blockedCodes.some(c=>normalizeDispatchCode(c)!==c)||kind==='private'&&blockedCodes.length)throw Error('Invalid excluded codes');
    if(new Set(cleanSuffixes.map(s=>s.protocol+':'+s.suffix)).size!==cleanSuffixes.length)throw Error('Duplicate suffix');
    if(!entries.length&&cleanSuffixes.length)throw Error('Missing entries');
    if(new Set(entries.map(e=>e.code)).size!==entries.length)return {...EMPTY,entries:[]};
    const version=field(raw.version,120,entries.length>0), source=field(raw.source,240,entries.length>0);
    if(!entries.length && (version || source || raw.importedAt))return {...EMPTY,entries:[]};
    const importedAt=entries.length ? new Date(raw.importedAt).toISOString() : null;
    if(entries.length && (!raw.importedAt || !Number.isFinite(Date.parse(raw.importedAt))))return {...EMPTY,entries:[]};
    return {enabled:raw.enabled,revision:raw.revision,version,source,importedAt,kind,entries,suffixes:cleanSuffixes,blockedCodes};
  }catch(_){return {...EMPTY,entries:[]};}
}
function createStore({read,write,now=()=>new Date(),revision=randomUUID}){
  const get=()=>validateStored(read(KEY,null));
  const save=value=>{const next={...value,revision:revision()};write(KEY,next);return next;};
  return {
    get,
    setEnabled(enabled){
      if(typeof enabled !== 'boolean')throw Error('Enabled must be true or false');
      return save({...get(),enabled});
    },
    importReference(value){
      if(value?.authorized!==true)throw Error('Confirm permission to store and display this reference');
      const version=field(value.version,120,true),source=field(value.source,240,true);
      const kind=value.kind===undefined?'private':value.kind;
      if(!['private','community'].includes(kind))throw Error('Invalid reference kind');
      const entries=parseCsv(value.csv);
      // Disable display until the admin reviews and explicitly enables the new version.
      return save({enabled:false,version,source,kind,importedAt:now().toISOString(),entries,suffixes:[],blockedCodes:[]});
    },
    importCommunity(value){
      if(value?.authorized!==true)throw Error('Confirm permission to store and display this reference');
      const version=field(value.version,120,true),source=field(value.source,240,true);
      const parsed=parseCommunity(value.text);
      if(!parsed.entries.length)throw Error('No unambiguous entries found');
      const reference=save({enabled:false,version,source,kind:'community',importedAt:now().toISOString(),entries:parsed.entries,suffixes:parsed.suffixes,blockedCodes:parsed.blockedCodes});
      return {reference,excluded:parsed.excluded};
    },
    // The quick-import button explicitly confirms permission and enables
    // display. Do not guess an edition or original source from a filename.
    // Parsing and metadata validation finish before the single atomic write.
    importFile(value){
      if(value?.authorized!==true)throw Error('Import requires permission for private storage and display');
      const filename=field(value.filename,210,true);
      if(/[\\/]/.test(filename))throw Error('Provide a file name, not a path');
      const type=/\.csv$/i.test(filename)?'csv':/\.txt$/i.test(filename)?'txt':null;
      if(!type)throw Error('Choose a CSV or formatted community TXT file');
      const kind=value.kind===undefined?'community':value.kind;
      if(!['community','private'].includes(kind))throw Error('Invalid reference kind');
      if(kind==='private'&&type!=='csv')throw Error('A private edition reference requires CSV');
      const version=kind==='private'?field(value.version,120,true):
        (field(value.version??'',120)||'Edition unspecified (local import)');
      const source=kind==='private'?field(value.source,240,true):
        (field(value.source??'',240)||'Local file: '+filename);
      const parsed=type==='csv'?{entries:parseCsv(value.content),suffixes:[],blockedCodes:[],excluded:[]}:
        parseCommunity(value.content);
      if(!parsed.entries.length)throw Error('No unambiguous entries found in the file');
      const reference=save({enabled:true,version,source,kind,importedAt:now().toISOString(),
        entries:parsed.entries,suffixes:parsed.suffixes,blockedCodes:parsed.blockedCodes});
      return {reference,excluded:parsed.excluded};
    },
    removeReference(){return save({...EMPTY,entries:[]});}
  };
}
const store=createStore({
  read:(...a)=>require('./database').getSetting(...a),
  write:(...a)=>require('./database').setSetting(...a)
});
module.exports={...store,createStore,normalizeCode,normalizeDispatchCode,parseCsv,parseCommunity,COLUMNS,MAX_CSV_BYTES,MAX_ROWS};
