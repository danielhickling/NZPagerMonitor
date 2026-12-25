'use strict';
// Legacy FLEX_NEXT: baud/levels|frame|capcode|address flags|type number|type|payload.
// Timestamped FLEX_NEXT (verified against multimon-ng tag 1.6.1):
// timestamp+offset|baud/levels|frame|primary [members]|address kind|type|flags|payload.
// Keep the original decoder line in the caller's raw field. A group page is
// one page addressed to the primary capcode, not a delivery to each member.
const LEGACY=/^FLEX_NEXT\|(\d+)\/([24])\|(\d{2}\.\d{3}\.[A-D])\|(\d{1,10})\|([LS][GS])\|([0-7])\|(ALN|NUM|TON|BIN|UNK)\|([\s\S]*)$/i;
const TIMESTAMPED=/^FLEX_NEXT\|(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2})\|(\d+)\/([24])\|(\d{2}\.\d{3}\.[A-D])\|(\d{1,10}(?: \d{1,10})*)\|([SLIT])\|(ALN|NUM|SNUM|NNUM|SMSG)\|([^|]{1,160})\|([\s\S]*)$/i;
const FUNC={ALN:3,NUM:1,TON:0,BIN:3,UNK:3};
const HEADER_FLAGS=/^([KCF?])\.(\d{1,3})\/([0-3])\.N\d{1,2}(?:\.(?:R\d{1,2}|M|P|K[+-]|SIG[+-]|DUP\+?|G\d{1,2}))*$/i;

function parseTimestamped(line) {
  const m=TIMESTAMPED.exec(line);
  if (!m) return null;
  const [,timestamp,baud,levels,frame,addresses,addressKind,typeTag,flags,message]=m;
  const [capcode,...memberCodes]=addresses.split(' ');
  if (!Number(capcode) || (memberCodes.length && addressKind.toUpperCase()!=='T')) return null;
  // Only supported user pages, not FLEXTIME, BCH, network instructions,
  // special/secure/unknown traffic, or binary frames. Do not derive a
  // recipient from a group membership list or guess missing fields.
  const tag=typeTag.toUpperCase();
  let type=tag, typeNumber, linkIncomplete=false;
  if (tag==='SMSG') {
    if (flags==='K.TON' && message==='') {type='TON';typeNumber=2;}
    else if (flags==='K.NUM') {type='NUM';typeNumber=2;}
    else return null;
  } else {
    const mat=HEADER_FLAGS.exec(flags);
    const isPartial=/^PARTIAL\.N\d{1,2}\.K[+-]$/i.test(flags);
    if (!mat && !(tag==='ALN' && isPartial)) return null;
    if (tag==='ALN') {
      typeNumber=5;
      // Missing leading/link fragments are kept as partial, never joined by
      // the application-level multipart heuristic or auto-geocoded.
      linkIncomplete=isPartial || message.includes("<...>") || (mat && (['F','?'].includes(mat[1].toUpperCase()) || (mat[1].toUpperCase()==='C' && Number(mat[2])===0)));
    } else {
      if (!mat || mat[1].toUpperCase()!=='K') return null;
      typeNumber={NUM:3,SNUM:4,NNUM:7}[tag];
      type='NUM';
    }
  }
  return {protocol:'FLEX',baud:null,capcode,funcbits:FUNC[type],message,frame,
    fragment:flags,addressFlags:addressKind.toUpperCase(),type,typeNumber,memberCodes,
    mode:baud+'/'+levels,format:'timestamped',timestamp,linkIncomplete:!!linkIncomplete};
}

function parseFlexNext(line) {
  if (typeof line !== 'string' || line.includes('\n')) return null;
  const modern=parseTimestamped(line);
  if (modern) return modern;
  const m=LEGACY.exec(line);
  if(!m) return null;
  const [,baud,levels,frame,capcode,flags,typeNumber,type0,rest]=m;
  const type=type0.toUpperCase(), addressFlags=flags.toUpperCase();
  let message=rest,fragment=null;
  const memberCodes=[];
  if(type==='ALN') {
    const f=/^([0-3]\.[01]\.[KCF?])\|([\s\S]*)$/i.exec(message);
    if(!f) return null;
    fragment=f[1]; message=f[2];
    if(addressFlags.endsWith('G')) {
      let member;
      while((member=/^(\d{10})\|/.exec(message))) {
        memberCodes.push(member[1]); message=message.slice(member[0].length);
      }
    }
  }
  return {protocol:'FLEX',baud:null,capcode,funcbits:FUNC[type],message,
    frame,fragment,addressFlags,type,typeNumber:Number(typeNumber),memberCodes,
    mode:baud+'/'+levels,format:'legacy',linkIncomplete:false};
}
module.exports={parseFlexNext};
