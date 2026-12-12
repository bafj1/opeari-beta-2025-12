import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { supabase } from '../../lib/supabase';
import { useLang } from '../../lib/i18n';
import { onboardingLang } from '../../lib/onboardingEsGate';
import { TRAVEL_MILE_CHIPS } from '../../lib/caregiverPreferences';
import { cityForZip } from '../../lib/zipCity';
import { ARRANGEMENT_EXTRAS, arrangementTypesFrom, CARE_CARDS, CARE_DETAILS, careStateFrom,
    EXPLORE_INTERESTS, memberSides, mergeLegacy, ONB, ONB2, preferencesCgWrite, SERVICE_LABELS } from '../../lib/onboardingModel';

// The ONE Settings editor for onboarding answers (2026-12-11): care
// preferences, Help shape what's next, location/display, caregiver
// travel. Verifier round: this panel also owns arrangement_types
// (care chips + the long-term/flexible extras — the duplicate
// "Kinds of Care You Want" chips are gone and that save no longer
// writes the column) and location display including "don't show"
// (privacy_show_location; the PrivacyPanel toggle is gone and the
// Settings save no longer writes it). "Cities You Cover" stays its
// own optional profile-context field in Caregiver Details.
// 'both' and caregiver-profile-only members keep BOTH sides here:
// travel/Flexible and the family neighborhood/display. Care detail
// is one shared column, so a both-role list is shared too — flagged
// in the PR, never silently split or dropped. Spanish pending review.
const G='#1E6B4E',INK='#2F3E34',SEC='#546E5C',BD='#6E8C7E';
const input:CSSProperties={width:'100%',boxSizing:'border-box',background:'#fff',border:`1.5px solid ${BD}`,borderRadius:14,padding:'12px 13px',color:INK,fontFamily:'Inter, sans-serif',fontSize:16};
const label:CSSProperties={display:'block',fontSize:12,fontWeight:700,color:'#17573F',margin:'13px 0 7px',fontFamily:'Inter, sans-serif'};
const hint:CSSProperties={fontSize:12.5,color:SEC,fontFamily:'Inter, sans-serif',margin:'4px 0 0',lineHeight:1.42};
const toggle=(l:string[],v:string)=>l.includes(v)?l.filter(x=>x!==v):[...l,v];
function Chip({on,onClick,children}:{on:boolean;onClick:()=>void;children:ReactNode}){
 return <button type="button" aria-pressed={on} onClick={onClick} style={{minHeight:44,padding:'8px 14px',borderRadius:999,cursor:'pointer',border:`1.5px solid ${on?G:BD}`,background:on?G:'#fff',color:on?'#FFFAF5':INK,fontFamily:'Inter, sans-serif',fontWeight:600,fontSize:13.5}}>{on?'✓ ':''}{children}</button>;}
export default function PreferencesPanel(){
 const lang=onboardingLang(useLang()); const t=ONB[lang]; const c=ONB2[lang]; // whole panel is #148-new
 const [s,setS]=useState<any>(null); const [msg,setMsg]=useState(''); const [finding,setFinding]=useState(false); const seq=useRef(0);
 useEffect(()=>{(async()=>{
  const {data:{user}}=await supabase.auth.getUser(); if(!user) return;
  const {data:m,error:mErr}=await supabase.from('members').select('*').eq('id',user.id).maybeSingle(); if(!m||mErr) return;
  const {data:p,error:pErr}=await supabase.from('caregiver_profiles').select('*').eq('user_id',user.id).maybeSingle();
  // Fail closed (verifier 2026-12-11): a failed profile read is
  // unknown, not "no profile" — no editor at all beats a guessed
  // single-role save overwriting dual care columns.
  if(pErr) return;
  const sides=memberSides(m); // role column UNION roles array
  const cg=sides.caregiver||!!p;
  const fam=sides.family||!cg;
  const legacy=[...(fam?m.care_types||[]:[]),...(cg?[...(p?.service_interests||[]),p?.service_type].filter(Boolean):[])];
  const care=careStateFrom(m.onboarding_care_interests,legacy,cg?p?.arrangement_types||[]:[]);
  setS({id:user.id,cg,fam,hasProfile:!!p,zip:m.zip_code||'',city:m.city||'',hood:m.neighborhood_name||'',
   display:m.privacy_show_location===false?'hidden':(fam&&m.location_display==='neighborhood'?'neighborhood':'city'),
   details:care.details,preserved:care.preserved,
   extras:(p?.arrangement_types||[]).filter((x:string)=>(ARRANGEMENT_EXTRAS as readonly string[]).includes(x)),
   explore:m.explore_interests||[],miles:p?.max_travel_miles??null,flexible:!!p?.travel_flexible,serviceType:p?.service_type||null});
 })();},[]);
 if(!s) return null;
 const set=(k:string,v:any)=>setS({...s,[k]:v});
 const onZip=(v:string)=>{const z=v.replace(/\D/g,'').slice(0,5); const n=++seq.current;
  setS({...s,zip:z,city:'',hood:'',display:s.display==='hidden'?'hidden':'city'}); // a ZIP change never unhides if(z.length!==5){setFinding(false);return;}
  setFinding(true); cityForZip(z).then(city=>{if(seq.current!==n)return; setFinding(false);
   if(city) setS((x:any)=>x.zip===z&&!x.city?{...x,city}:x);});};
 const onCity=(v:string)=>{seq.current++; setFinding(false); set('city',v);}; // a hand edit always wins
 const save=async()=>{ setMsg('');
  if(s.zip.length!==5){setMsg(c.zipError);return;} if(!s.city.trim()){setMsg(c.cityError);return;}
  if(s.display==='neighborhood'&&!s.hood.trim()){setMsg(c.hoodError);return;}
  try{
   const legacy=mergeLegacy(s.details,s.preserved);
   // Dual-role guard: one shared detail column cannot say needing
   // vs giving, so a both-sides save touches location/travel/explore
   // only and leaves every care column exactly as stored.
   const dual=s.cg&&s.fam;
   // Dual never CREATES a caregiver profile (verifier 2026-12-11):
   // an existing one gets zip/travel by update, none gets no write.
   const cgWrite=preferencesCgWrite({cg:s.cg,fam:s.fam,hasProfile:!!s.hasProfile});
   if(cgWrite!=='none'){
    const cgPayload={zip_code:s.zip,
     ...(dual?{}:{service_interests:legacy,arrangement_types:arrangementTypesFrom(s.details,s.extras),
     service_type:(s.serviceType==='pet_care'&&s.explore.includes('pet_care')?'pet_care':s.serviceType&&(legacy as string[]).includes(s.serviceType)?s.serviceType:legacy[0]||null)}),
     max_travel_miles:s.flexible?null:s.miles,travel_flexible:!!s.flexible,max_travel_unit:'miles'};
    const {error}=cgWrite==='update'
     ? await supabase.from('caregiver_profiles').update(cgPayload).eq('user_id',s.id)
     : await supabase.from('caregiver_profiles').upsert({user_id:s.id,...cgPayload},{onConflict:'user_id'});
    if(error) throw error; }
   const {data:rows,error}=await supabase.from('members').update({zip_code:s.zip,city:s.city.trim(),
    neighborhood_name:s.fam?(s.hood.trim()||null):null,
    location_display:s.display==='neighborhood'?'neighborhood':'city',
    privacy_show_location:s.display!=='hidden',
    neighborhood:s.display==='neighborhood'&&s.hood.trim()?`${s.hood.trim()}, ${s.city.trim()}`:s.city.trim(),
    ...(dual?{}:{onboarding_care_interests:s.details}),explore_interests:s.explore,
    nanny_share_interest:s.explore.includes('nanny_share'),
    ...(s.fam&&!dual?{care_types:legacy}:{})}).eq('id',s.id).select('id');
   if(error||!rows?.length) throw error||new Error('row');
   setMsg(lang==='es'?'Guardado.':'Saved.');
  }catch{ setMsg(t.saveFailed); } };
 const H=({children}:{children:ReactNode})=><h2 style={{fontFamily:'Comfortaa, sans-serif',fontSize:19,color:G,margin:'18px 0 2px'}}>{children}</h2>;
 return <section style={{background:'#FFFAF5',border:'1.5px solid #CFE6DC',borderRadius:24,padding:'6px 16px 18px',marginTop:16}}>
  <H>{s.cg&&!s.fam?c.cgWhere:c.villageQ}</H><p style={hint}>{s.cg&&!s.fam?c.cgWhereSub:c.villageSub}</p>
  <div style={{display:'grid',gridTemplateColumns:'120px 1fr',gap:8}}>
   <div><label style={label}>{t.zip}</label><input style={input} value={s.zip} inputMode="numeric" maxLength={5} onChange={e=>onZip(e.target.value)}/></div>
   <div><label style={label}>{c.city}</label><input style={input} value={s.city} maxLength={60} onChange={e=>onCity(e.target.value)}/></div></div>
  <p style={hint}>{finding?c.findingCity:c.cityHint}</p>
  {s.fam&&<><label style={label}>{c.hood}</label><input style={input} value={s.hood} maxLength={60} onChange={e=>set('hood',e.target.value)}/><p style={hint}>{c.hoodHint}</p></>}
  <div style={{display:'flex',flexWrap:'wrap',gap:7,marginTop:9}}><Chip on={s.display==='city'} onClick={()=>set('display','city')}>{c.showCity}</Chip>
   {s.fam&&<Chip on={s.display==='neighborhood'} onClick={()=>set('display','neighborhood')}>{c.showHood}</Chip>}
   <Chip on={s.display==='hidden'} onClick={()=>set('display','hidden')}>{c.showNone}</Chip></div>
  <p style={{...hint,marginTop:9}}>{s.fam?c.privacyLine:c.cgPrivacy}</p>
  {s.cg&&<><label style={label}>{c.travel}</label><p style={{...hint,marginBottom:8}}>{c.travelHint}</p>
   <div style={{display:'flex',flexWrap:'wrap',gap:7}}>{TRAVEL_MILE_CHIPS.map(m=><Chip key={m} on={!s.flexible&&s.miles===m} onClick={()=>setS({...s,flexible:false,miles:s.miles===m&&!s.flexible?null:m})}>{c.miles(m)}</Chip>)}
   <Chip on={!!s.flexible} onClick={()=>setS({...s,flexible:!s.flexible,miles:null})}>{c.flexible}</Chip></div></>}
  {s.cg&&s.fam?<><H>{c.needsTitle}</H><p style={hint}>{c.dualCareNote}</p></>:<><H>{s.cg?c.offerTitle:c.needsTitle}</H><p style={{...hint,marginBottom:9}}>{s.cg?c.offerHint:c.needsHint}</p>
  <div style={{display:'flex',flexWrap:'wrap',gap:7}}>{CARE_DETAILS.map(k=><Chip key={k} on={s.details.includes(k)} onClick={()=>set('details',toggle(s.details,k))}>{CARE_CARDS[lang][k][0]}</Chip>)}
   {s.preserved.map((k:string)=><Chip key={k} on onClick={()=>set('preserved',s.preserved.filter((x:string)=>x!==k))}>{SERVICE_LABELS[lang][k as keyof typeof SERVICE_LABELS.en]||k} ×</Chip>)}</div>
  {s.preserved.length>0&&<p style={hint}>{c.onFile}</p>}
  {s.cg&&<><label style={label}>{c.alsoOpen}</label>
   <div style={{display:'flex',flexWrap:'wrap',gap:7}}>{ARRANGEMENT_EXTRAS.map(k=><Chip key={k} on={s.extras.includes(k)} onClick={()=>set('extras',toggle(s.extras,k))}>{c.arrangementExtras[k]}</Chip>)}</div></>}</>}
  <H>{c.explore}</H><p style={{...hint,marginBottom:9}}>{c.exploreHint}</p>
  <div style={{display:'flex',flexWrap:'wrap',gap:7}}>{EXPLORE_INTERESTS.map(k=><Chip key={k} on={s.explore.includes(k)} onClick={()=>set('explore',toggle(s.explore,k))}>{(s.cg&&!s.fam?c.exploreCg:c.exploreCards)[k][0]}</Chip>)}</div>
  {msg&&<p role="status" style={{...hint,marginTop:12}}>{msg}</p>}
  <button type="button" onClick={save} style={{width:'100%',minHeight:51,borderRadius:999,border:'none',background:G,color:'#FFFAF5',fontFamily:'Comfortaa, sans-serif',fontWeight:700,fontSize:16,cursor:'pointer',marginTop:16}}>{lang==='es'?'Guardar preferencias':'Save preferences'}</button>
 </section>;
}
