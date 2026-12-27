// Display-only message spans. The first matching enabled custom rule retains
// its existing precedence; the literal dispatch priority overrides only its own
// characters. No message text is altered, and regex capture groups never repeat
// characters in the rendered result.
const priorityColors={
  PURPLE:{color:'#6b21a8',bg:'#f3e8ff'},
  RED:{color:'#b91c1c',bg:'#fee2e2'},
  ORANGE:{color:'#9a3412',bg:'#ffedd5'},
  GREEN:{color:'#166534',bg:'#dcfce7'},
  YELLOW:{color:'#854d0e',bg:'#fef9c3'},
  BLUE:{color:'#1e40af',bg:'#dbeafe'},
  WHITE:{color:'#ffffff',bg:'#374151'},
  GREY:{color:'#374151',bg:'#e5e7eb'},
  GRAY:{color:'#374151',bg:'#e5e7eb'}
};
function customRanges(text,rules){
  if(!text||!rules?.length)return [];
  for(const rule of rules){
    if(!rule.enabled||!rule.pattern)continue;
    try{
      const escaped=rule.is_regex?rule.pattern:rule.pattern.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      const re=new RegExp(escaped,'gi');
      const hl={color:rule.color||'#ffb800',bg:rule.bg||(rule.color||'#ffb800')+'35'};
      const ranges=[];
      for(const match of text.matchAll(re)){
        if(match[0])ranges.push({start:match.index,end:match.index+match[0].length,hl});
      }
      if(ranges.length)return ranges;
    }catch(_){}
  }
  return [];
}
export function highlightMessageSegments(text,rules,priority=null){
  if(typeof text!=='string'||!text)return null;
  const custom=customRanges(text,rules);
  const color=priority&&Object.hasOwn(priorityColors,priority.color)?priorityColors[priority.color]:null;
  const span=color&&Number.isInteger(priority.start)&&Number.isInteger(priority.end)&&
    priority.start>=0&&priority.end>priority.start&&priority.end<=text.length?
    {...priority,hl:color}:null;
  if(!custom.length&&!span)return null;
  const boundaries=new Set([0,text.length]);
  for(const range of custom){boundaries.add(range.start);boundaries.add(range.end);}
  if(span){boundaries.add(span.start);boundaries.add(span.end);}
  const ordered=[...boundaries].sort((a,b)=>a-b),segments=[];
  let index=0;
  for(let i=0;i<ordered.length-1;i++){
    const start=ordered[i],end=ordered[i+1];
    while(index<custom.length&&custom[index].end<=start)index++;
    const inPriority=!!span&&start>=span.start&&end<=span.end;
    const rule=custom[index];
    const hl=inPriority?span.hl:rule&&start>=rule.start&&end<=rule.end?rule.hl:null;
    const prev=segments[segments.length-1];
    const value=text.slice(start,end);
    // Rejoin segments split by an overlapping custom rule, so a priority
    // has one mark rather than multiple padded chips.
    if(prev&&prev.hl===hl&&prev.priority===inPriority)prev.text+=value;
    else segments.push({text:value,hl,priority:inPriority});
  }
  return segments;
}
