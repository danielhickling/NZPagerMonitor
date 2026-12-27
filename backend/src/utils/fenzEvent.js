'use strict';
// A complete literal incident reference, never a prefix or guessed repair.
function normalizeFenzEvent(value){
  const m=/^#?(F\d{7})$/i.exec(String(value||'').trim());return m?m[1].toUpperCase():null;
}
function fenzEventIds(message){
  if(!/^FLEX(?:_NEXT)?$/i.test(String(message?.protocol||'')))return [];
  return [...new Set([...String(message?.message||'').matchAll(/#(F\d{7})(?![A-Z0-9])/gi)].map(m=>m[1].toUpperCase()))];
}
function matchesFenzEvent(message,event){
  return !!event&&fenzEventIds(message).includes(event);
}
module.exports={normalizeFenzEvent,fenzEventIds,matchesFenzEvent};
