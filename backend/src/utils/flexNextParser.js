'use strict';
// multimon-ng 1.3.1-style FLEX_NEXT textual format.
// FLEX_NEXT|baud/levels|cycle.frame.phase|capcode|address flags|type number|type|[alpha fragment|]payload
// The group address is preserved, as are all original fields in the caller's raw line.
// Do not reinterpret member addresses as individual message deliveries.
const HEADER=/^FLEX_NEXT\|(\d+)\/([24])\|(\d{2}\.\d{3}\.[A-D])\|(\d{1,10})\|([LS][GS])\|([0-7])\|(ALN|NUM|TON|BIN|UNK)\|([\s\S]*)$/i;
const FUNC={ALN:3,NUM:1,TON:0,BIN:3,UNK:3};
function parseFlexNext(line) {
  const m=HEADER.exec(line);
  if(!m) return null;
  const [,baud,levels,frame,capcode,flags,typeNumber,type0,rest]=m;
  const type=type0.toUpperCase(), addressFlags=flags.toUpperCase();
  let message=rest,fragment=null;
  const memberCodes=[];
  if(type==='ALN') {
    const f=/^([0-3]\.[01]\.[KCF?])\|([\s\S]*)$/i.exec(message);
    if(!f) return null;
    fragment=f[1]; message=f[2];
    // FLEX_NEXT inserts known group member capcodes as zero-padded ten-digit fields.
    if(addressFlags.endsWith('G')) {
      let member;
      while((member=/^(\d{10})\|/.exec(message))) {
        memberCodes.push(member[1]); message=message.slice(member[0].length);
      }
    }
  }
  return {protocol:'FLEX',baud:null,capcode,funcbits:FUNC[type],message,
    frame,fragment,addressFlags,type,typeNumber:Number(typeNumber),memberCodes};
}
module.exports={parseFlexNext};
