import { createContext, useContext, useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useAuth } from './AuthContext.jsx';
import { useSite } from './SiteContext.jsx';
import { referenceIndex } from '../utils/mpdsDisplay.mjs';

const BASE=import.meta.env.VITE_BACKEND_URL||'';
const ROOT='/admin/mpds-reference';
const Ctx=createContext({reference:null,index:null,loading:false,error:null,refresh:async()=>{},request:async()=>{throw Error('Platform admin access required');}});

// Private reference only, not a public feed payload or local-storage entry.
// A session or country change immediately hides the old reference.
export function MpdsReferenceProvider({children}){
  const {user,token}=useAuth();
  const {geocodeCountry}=useSite();
  const allowed=!!(user?.isPlatformAdmin&&!user.isGuest&&token&&geocodeCountry==='nz');
  const [snapshot,setSnapshot]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState(null);
  const latest=useRef(null),serial=useRef(0);
  const request=useCallback(async(method,suffix='',body)=>{
    if(!allowed)throw Error('Platform admin access required');
    const r=await fetch(BASE+ROOT+suffix,{
      method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      ...(body===undefined?{}:{body:JSON.stringify(body)})
    });
    const data=await r.json().catch(()=>({}));
    if(!r.ok)throw Error(data.error||'MPDS reference request failed');
    return data;
  },[allowed,token]);
  const refresh=useCallback(async(force=false)=>{
    if(!allowed)return null;
    const id=++serial.current;
    const previous=latest.current?.token===token?latest.current:null;
    if(force||!previous)setLoading(true);
    try{
      const data=await request('GET',!force&&previous?'?revision='+encodeURIComponent(previous.reference.revision):'');
      if(id!==serial.current)return null;
      if(!data.notModified){
        if(typeof data.enabled!=='boolean'||!Array.isArray(data.entries)||typeof data.revision!=='string')throw Error('Invalid MPDS reference response');
        const next={token,reference:data};
        latest.current=next;setSnapshot(next);
      }
      setError(null);
      return data.notModified?previous?.reference||null:data;
    }catch(e){
      if(id===serial.current){
        latest.current=null;setSnapshot(null);setError(e.message);
      }
      return null;
    }finally{if(id===serial.current)setLoading(false);}
  },[allowed,token,request]);
  useEffect(()=>{
    latest.current=null;setSnapshot(null);setError(null);setLoading(false);
    if(!allowed)return;
    void refresh(true);
    // Check revision only every minute and when returning to the tab.
    const poll=()=>{if(document.visibilityState==='visible')void refresh();};
    const timer=setInterval(poll,60000);
    document.addEventListener('visibilitychange',poll);
    return()=>{serial.current++;clearInterval(timer);document.removeEventListener('visibilitychange',poll);latest.current=null;};
  },[allowed,token,refresh]);
  const reference=allowed&&snapshot?.token===token?snapshot.reference:null;
  const index=useMemo(()=>referenceIndex(reference),[reference]);
  const value=useMemo(()=>({reference,index,loading:allowed&&loading,error:allowed?error:null,refresh,request}),[reference,index,allowed,loading,error,refresh,request]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useMpdsReference=()=>useContext(Ctx);
