'use strict';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function isHealthy(h,sha,id,configured=null){
  return !!(h?.ok&&h.gitHash===sha&&h.dependencyStack===id&&h.dependencyMode===(id==='system'?'system':'managed')&&
    Number.isInteger(h.sdr?.configured)&&h.sdr.configured>=0&&h.sdr.ready===h.sdr.configured&&
    (configured===null||h.sdr.configured===configured));
}
async function waitHealthy(read,sha,id,configured,{pause=sleep,abort=()=>false,attempts=20,consecutive=6}={}){
  let n=0;
  for(let i=0;i<attempts;i++){
    if(abort())return false;
    n=isHealthy(read(),sha,id,configured)?n+1:0;
    if(n===consecutive)return true;
    if(i+1<attempts)await pause(5000);
  }
  return false;
}
module.exports={isHealthy,waitHealthy};
