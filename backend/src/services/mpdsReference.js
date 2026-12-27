'use strict';
// Local, explicitly authorised reference data. No clinical interpretation is
// shipped with the application; no model inference and no ingest/export changes.
const { randomUUID } = require('node:crypto');
const KEY = 'nz_mpds_reference';
const COLUMNS = ['code', 'protocol_label', 'level_label', 'determinant_label', 'suffix_label'];
const MAX_CSV_BYTES = 512 * 1024, MAX_ROWS = 5000;
const CTRL = /[\x00-\x1f\x7f\uFFFD]/;
const EMPTY = Object.freeze({enabled:false, revision:'empty', version:'', source:'', importedAt:null, entries:[]});

function normalizeCode(value) {
  if (typeof value !== 'string' || value.length>16 || CTRL.test(value)) return null;
  const m = /^(\d{1,2})([A-EO])(\d{2})([A-Z]{0,4})$/i.exec(value.trim());
  if (!m || Number(m[1]) < 1) return null;
  return m[1].padStart(2,'0') + m[2].toUpperCase() + m[3] + m[4].toUpperCase();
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
  const code=normalizeCode(row?.code);
  if(!code)throw Error('Invalid determinant code');
  const clean={code};
  for(const k of COLUMNS.slice(1)) clean[k]=field(row[k],180);
  if(!clean.protocol_label && !clean.level_label && !clean.determinant_label && !clean.suffix_label)
    throw Error('At least one reference description is required');
  if(!/[A-Z]$/.test(code) && clean.suffix_label) throw Error('Suffix description without a suffix');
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
function validateStored(raw) {
  if(!raw || typeof raw!=='object')return {...EMPTY,entries:[]};
  try{
    if(typeof raw.enabled!=='boolean' || typeof raw.revision!=='string' ||
      !/^(?:empty|[0-9a-f-]{36})$/i.test(raw.revision) ||
      !Array.isArray(raw.entries) || raw.entries.length>MAX_ROWS)return {...EMPTY,entries:[]};
    const entries=raw.entries.map(normalizeEntry);
    if(new Set(entries.map(e=>e.code)).size!==entries.length)return {...EMPTY,entries:[]};
    const version=field(raw.version,120,entries.length>0), source=field(raw.source,240,entries.length>0);
    if(!entries.length && (version || source || raw.importedAt))return {...EMPTY,entries:[]};
    const importedAt=entries.length ? new Date(raw.importedAt).toISOString() : null;
    if(entries.length && (!raw.importedAt || !Number.isFinite(Date.parse(raw.importedAt))))return {...EMPTY,entries:[]};
    return {enabled:raw.enabled,revision:raw.revision,version,source,importedAt,entries};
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
      const entries=parseCsv(value.csv);
      // Disable display until the admin reviews and explicitly enables the new version.
      return save({enabled:false,version,source,importedAt:now().toISOString(),entries});
    },
    removeReference(){return save({...EMPTY,entries:[]});}
  };
}
const store=createStore({
  read:(...a)=>require('./database').getSetting(...a),
  write:(...a)=>require('./database').setSetting(...a)
});
module.exports={...store,createStore,normalizeCode,parseCsv,COLUMNS,MAX_CSV_BYTES,MAX_ROWS};
