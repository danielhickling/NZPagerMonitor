'use strict';
// Separate, read-only worker. Do not repair, create or delete files.
// Keep result bounded and never print SQLite error strings, paths or row contents.
const fs=require('node:fs');
function checkDatabase(file,database,open=require('better-sqlite3')){
  let db;
  try{
    if(!fs.existsSync(file))return {database,status:database==='archive'?'not_present':'unavailable'};
    db=new open(file,{readonly:true,fileMustExist:true,timeout:1000});
    db.pragma('query_only = ON');
    const result=db.prepare('PRAGMA quick_check(1)').all();
    return {database,status:result.length===1&&Object.values(result[0])[0]==='ok'?'ok':'corrupt'};
  }catch(e){
    return {database,status:/^SQLITE_(CORRUPT|NOTADB)(?:_|$)/.test(e.code||'')?'corrupt':'unavailable'};
  }finally{try{db?.close();}catch(_){}}
}
if(require.main===module){
  const [live,archive]=process.argv.slice(2);
  if(!live||!archive)process.exit(2);
  console.log(JSON.stringify({checks:[checkDatabase(live,'live'),checkDatabase(archive,'archive')]}));
}
module.exports={checkDatabase};
