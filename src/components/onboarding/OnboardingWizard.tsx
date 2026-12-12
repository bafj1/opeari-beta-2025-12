import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Clock, Flower2, HeartHandshake, Home, Moon, PawPrint, Phone, Sparkles, Sprout, Sun } from 'lucide-react';
import { formatUsPhone } from '../../lib/waitlistInput';
import { cityForZip } from '../../lib/zipCity';
import { Link } from 'react-router-dom';
import { useOnboarding } from './useOnboarding';
import OnboardingLayout from './OnboardingLayout';
import { useLang } from '../../lib/i18n';
import { onboardingLang } from '../../lib/onboardingEsGate';
import { TRAVEL_MILE_CHIPS } from '../../lib/caregiverPreferences';
import {
    AGE_GROUPS_ONB, BLOCKS, CARE_CARDS, CARE_CARDS_CG, CARE_DETAILS, DAYS, EXPLORE_INTERESTS, isPhone, SERVICE_LABELS,
    EXPECTING_TIMING, EXPECTING_TIMING_ES, LANGUAGES_ONB, ONB, ONB2, YEARS_ONB,
} from '../../lib/onboardingModel';

// Approved-mock onboarding (Breada, 2026-12-11): warm shell, hero
// only on welcome/finish, tap cards, segmented progress, sticky-ish
// pill CTA. Location is scalable: ZIP + derived/correctable city,
// optional display-only neighborhood (family), caregiver-set travel
// distance. No curated bubbles. Explore interests are not bookable.
const G = '#1E6B4E', INK = '#2F3E34', SEC = '#546E5C', BD = '#6E8C7E';
const input: CSSProperties = { width:'100%', boxSizing:'border-box', background:'#fff',
    border:`1.5px solid ${BD}`, borderRadius:14, padding:'12px 13px', color:INK,
    fontFamily:'Inter, sans-serif', fontSize:16, outline:'none' };
const label: CSSProperties = { display:'block', fontSize:12, fontWeight:700, color:'#17573F',
    margin:'13px 0 7px', fontFamily:'Inter, sans-serif' };
const hint: CSSProperties = { fontSize:12.5, color:SEC, fontFamily:'Inter, sans-serif', margin:'4px 0 0', lineHeight:1.42 };
function Chip({on,onClick,children}:{on:boolean;onClick:()=>void;children:ReactNode}) {
    return <button type="button" aria-pressed={on} onClick={onClick} style={{ minHeight:44, padding:'8px 14px',
        borderRadius:999, cursor:'pointer', border:`1.5px solid ${on?G:BD}`, background:on?G:'#fff',
        color:on?'#FFFAF5':INK, fontFamily:'Inter, sans-serif', fontWeight:600, fontSize:13.5 }}>{on?'✓ ':''}{children}</button>;
}
const Chips=({children}:{children:ReactNode})=><div style={{display:'flex',flexWrap:'wrap',gap:7}}>{children}</div>;
const Title=({children}:{children:ReactNode})=>(<>
    <div aria-hidden="true" style={{width:34,height:5,borderRadius:99,background:'#F8C3B3',margin:'4px 0 9px'}}/>
    <h1 id="onboarding-step-title" tabIndex={-1} style={{fontFamily:'Comfortaa, sans-serif',color:G,fontSize:25.5,margin:'0 0 6px',lineHeight:1.13,outline:'none'}}>{children}</h1></>);
const toggle=(l:string[],v:string)=>l.includes(v)?l.filter(x=>x!==v):[...l,v];
const CARE_ICONS:Record<string,any>={occasional_babysitting:Clock,backup_childcare:Sparkles,part_time_nanny:Sprout,full_time_nanny:Sun,live_in_nanny:Home,birth_doula:Flower2,postpartum_doula:HeartHandshake,overnight_newborn:Moon,nanny_share:HeartHandshake,travel_vacation:Sun,pet_care:PawPrint};
function Card({on,onClick,title,sub,peach,icon}:{on:boolean;onClick:()=>void;title:string;sub:string;peach?:boolean;icon?:string}) { const Icon=icon?CARE_ICONS[icon]:null;
    return <button type="button" aria-pressed={on} onClick={onClick} style={{position:'relative',textAlign:'left',cursor:'pointer',
        background:on?'#E4F4EF':peach?'#F9E3D2':'#fff', border:on?`2px solid ${G}`:`1.5px ${peach?'dashed':'solid'} ${BD}`,
        borderRadius:18, padding:'11px 12px', minHeight:72, fontFamily:'Inter, sans-serif', width:'100%'}}>
        {on&&<span aria-hidden="true" style={{position:'absolute',top:7,right:7,width:19,height:19,borderRadius:'50%',background:G,color:'#FFFAF5',display:'grid',placeItems:'center',fontSize:11}}>✓</span>}
        {Icon&&<span aria-hidden="true" style={{display:'grid',placeItems:'center',width:34,height:34,borderRadius:12,background:peach?'#FFFAF5':'#E4F4EF',color:G,marginBottom:6}}><Icon size={18}/></span>}
        <b style={{display:'block',fontSize:13.5,lineHeight:1.2,color:INK,paddingRight:16}}>{title}</b>
        <span style={{display:'block',fontSize:11.5,lineHeight:1.35,color:SEC,marginTop:3}}>{sub}</span></button>;
}
function Radio({on,onClick,title,sub}:{on:boolean;onClick:()=>void;title:string;sub?:string}) {
    return <button type="button" aria-pressed={on} onClick={onClick} style={{display:'flex',gap:10,alignItems:'flex-start',width:'100%',textAlign:'left',cursor:'pointer',
        padding:'11px 12px',border:on?`2px solid ${G}`:'1.5px solid #CFE6DC',borderRadius:14,background:on?'#E4F4EF':'#fff',marginTop:7,fontFamily:'Inter, sans-serif'}}>
        <span aria-hidden="true" style={{width:20,height:20,flex:'none',borderRadius:'50%',border:`2px solid ${on?G:BD}`,background:on?`radial-gradient(circle, ${G} 0 5.5px, #fff 6px)`:'#fff'}}/>
        <span><b style={{fontSize:13.5,color:INK}}>{title}</b>{sub&&<span style={{display:'block',fontSize:12,color:SEC,lineHeight:1.4,marginTop:2}}>{sub}</span>}</span></button>;
}

export default function OnboardingWizard() {
    const o=useOnboarding(); const {data,updateData:set,step,total}=o;
    const lang=onboardingLang(useLang()); const t=ONB[lang]; const c=ONB2[lang];
    const caregiver=data.intent==='caregiver'; const last=step===total-1;
    // Routing only, in-session: never stored as search status (2026-12-11 audit).
    const [routeFind,setRouteFind]=useState(false); const [routeBring,setRouteBring]=useState(false);
    const bringOnly=routeBring&&!routeFind;
    const [findingCity,setFindingCity]=useState(false); const zipSeq=useRef(0);
    const lookupCity=(z:string)=>{ const seq=++zipSeq.current; if(z.length!==5){setFindingCity(false);return;}
        setFindingCity(true); cityForZip(z).then(city=>{ if(zipSeq.current!==seq) return; setFindingCity(false); if(city) set('city',city); }); };
    const onCity=(v:string)=>{ zipSeq.current++; setFindingCity(false); set('city',v); }; // a hand edit always wins over an in-flight lookup
    useEffect(()=>{ if(!o.loading && data.zipCode.length===5 && !data.city) lookupCity(data.zipCode); // seeded ZIP, blank city
        // eslint-disable-next-line react-hooks/exhaustive-deps
    },[o.loading]);
    if (o.loading) return <OnboardingLayout step={0} total={total} intent={data.intent}><p style={{...hint,textAlign:'center',padding:40}}>{t.loading}</p></OnboardingLayout>;

    const onZip=(v:string)=>{ const z=v.replace(/\D/g,'').slice(0,5); set('zipCode',z);
        set('city',''); set('neighborhood',''); if(data.locationDisplay!=='hidden') set('locationDisplay','city'); lookupCity(z); }; // clear first: never a stale city, never unhide
    const hero=(title:string,img:string)=>(<div style={{borderRadius:26,background:'linear-gradient(120deg,#DDF1EA 0%,#EAF6F1 58%,#F9E3D2 130%)',
        padding:'10px 16px 4px',display:'grid',gridTemplateColumns:'1fr 118px',gap:6,overflow:'hidden'}}>
        <div><h1 id="onboarding-step-title" tabIndex={-1} style={{fontFamily:'Comfortaa, sans-serif',color:G,fontSize:24.5,lineHeight:1.13,margin:'6px 0',outline:'none'}}>{title}</h1></div>
        <img src={img} alt="" style={{width:132,height:148,objectFit:'contain',alignSelf:'end'}}/></div>);

    const confirm=(<>
        {hero(caregiver?c.cgTitle:c.homeTitle, caregiver?'/opeari-proud.webp':'/opeari-welcome-green.webp')}
        {o.roleBlocked ? <div style={{background:'#FDEEE8',borderRadius:18,padding:'12px 14px',marginTop:10}}><p style={{...hint,margin:0}}>{t.roleBlocked}</p></div>
        : o.roleUnknown ? <div style={{marginTop:12}}><Chips>
            <Chip on={data.intent==='family'} onClick={()=>set('intent','family')}>{c.familyCard}</Chip>
            <Chip on={data.intent==='caregiver'} onClick={()=>set('intent','caregiver')}>{c.cgCard}</Chip></Chips></div>
        : <div style={{background:'#FDEEE8',borderRadius:18,padding:'10px 13px',marginTop:10}}>
            <b style={{fontFamily:'Inter, sans-serif',color:'#17573F',fontSize:14}}>{caregiver?c.cgCard:c.familyCard}</b>
            <p style={hint}>{caregiver?c.cgCardSub:c.familyCardSub} <span style={{fontSize:11.5}}>{c.roleWrong}</span></p></div>}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
            <div><label style={label}>{t.firstName}</label><input style={input} value={data.firstName} autoComplete="given-name" onChange={e=>set('firstName',e.target.value)}/></div>
            <div><label style={label}>{t.lastName}</label><input style={input} value={data.lastName} autoComplete="family-name" onChange={e=>set('lastName',e.target.value)}/></div>
        </div>
        <label style={label}>{t.phone}</label>
        <div style={{position:'relative'}}><span aria-hidden="true" style={{position:'absolute',left:8,top:'50%',transform:'translateY(-50%)',width:32,height:32,borderRadius:'50%',background:'#E4F4EF',color:G,display:'grid',placeItems:'center'}}><Phone size={16}/></span>
        <input style={{...input,borderRadius:999,padding:'12px 16px 12px 50px',background:'#FFFAF5'}} value={formatUsPhone(data.phone)} inputMode="tel" autoComplete="tel" placeholder="(555) 014-2200" onChange={e=>set('phone',formatUsPhone(e.target.value))}/></div>
        <h2 style={{fontFamily:'Comfortaa, sans-serif',fontSize:19,color:G,margin:'18px 0 2px'}}>{caregiver?c.cgWhere:c.villageQ}</h2>
        <p style={hint}>{caregiver?c.cgWhereSub:c.villageSub}</p>
        <div style={{display:'grid',gridTemplateColumns:'120px 1fr',gap:8}}>
            <div><label style={label}>{t.zip}</label><input style={input} value={data.zipCode} inputMode="numeric" maxLength={5} autoComplete="postal-code" onChange={e=>onZip(e.target.value)}/></div>
            <div><label style={label}>{c.city}</label><input style={input} value={data.city} maxLength={60} onChange={e=>onCity(e.target.value)}/></div>
        </div>
        <p style={hint}>{findingCity?c.findingCity:c.cityHint}</p>
        {caregiver ? <>
            <label style={label}>{c.travel}</label><p style={{...hint,marginBottom:8}}>{c.travelHint}</p>
            <Chips>{TRAVEL_MILE_CHIPS.map(m=><Chip key={m} on={!data.travelFlexible&&data.travelMiles===m} onClick={()=>{set('travelFlexible',false);set('travelMiles',data.travelMiles===m&&!data.travelFlexible?null:m);}}>{c.miles(m)}</Chip>)}<Chip on={!!data.travelFlexible} onClick={()=>{set('travelFlexible',!data.travelFlexible);set('travelMiles',null);}}>{c.flexible}</Chip></Chips>
            <Radio on={data.locationDisplay==='city'} onClick={()=>set('locationDisplay','city')} title={c.showCity}/>
            <Radio on={data.locationDisplay==='hidden'} onClick={()=>set('locationDisplay','hidden')} title={c.showNone}/>
            <p style={{...hint,marginTop:9}}>{c.cgPrivacy}</p>
        </> : <>
            <label style={label}>{c.hood}</label>
            <input style={input} value={data.neighborhood} maxLength={60} onChange={e=>set('neighborhood',e.target.value)}/>
            <p style={hint}>{c.hoodHint}</p>
            <Radio on={data.locationDisplay==='city'} onClick={()=>set('locationDisplay','city')} title={c.showCity}/>
            <Radio on={data.locationDisplay==='neighborhood'} onClick={()=>set('locationDisplay','neighborhood')} title={c.showHood}/>
            <Radio on={data.locationDisplay==='hidden'} onClick={()=>set('locationDisplay','hidden')} title={c.showNone}/>
            <p style={{...hint,marginTop:9}}>{c.privacyLine}</p>
        </>}
        {!o.basicsOk&&data.intent&&<p style={{...hint,color:'#9C4A1F',marginTop:12}}>{!data.firstName.trim()?c.nameError:data.phone.trim()&&!isPhone(data.phone)?t.phoneError:data.zipCode.length!==5?c.zipError:!data.city.trim()?(findingCity?c.findingCity:c.cityError):c.hoodError}</p>}
    </>);

    const interests=(<>
        <Title>{caregiver?c.offerTitle:c.needsTitle}</Title>
        {!caregiver&&<><label style={label}>{c.routeQ}</label>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:7,marginBottom:12}}>
            <Card on={routeFind} onClick={()=>setRouteFind(!routeFind)} title={c.routeFind} sub={c.routeFindSub}/>
            <Card on={routeBring} onClick={()=>setRouteBring(!routeBring)} title={c.routeBring} sub={c.routeBringSub}/>
        </div></>}
        {bringOnly&&!caregiver ? <div style={{background:'#E4F4EF',borderRadius:18,padding:'12px 14px'}}><p style={{...hint,margin:0,color:INK}}>{c.routeBringNote}</p>
            {(data.careDetails.length>0||data.exploreInterests.length>0||(data.legacyPreserved||[]).length>0)&&<div style={{marginTop:10}}>
                <p style={{...hint,margin:'0 0 8px'}}>{c.bringOnFile}</p>
                <Chips>
                    {data.careDetails.map(k=><Chip key={k} on onClick={()=>set('careDetails',data.careDetails.filter(x=>x!==k))}>{CARE_CARDS[lang][k as keyof typeof CARE_CARDS.en]?.[0]||k} ×</Chip>)}
                    {data.exploreInterests.map(k=><Chip key={k} on onClick={()=>set('exploreInterests',data.exploreInterests.filter(x=>x!==k))}>{c.exploreCards[k]?.[0]||k} ×</Chip>)}
                    {(data.legacyPreserved||[]).map(k=><Chip key={k} on onClick={()=>set('legacyPreserved',data.legacyPreserved.filter(x=>x!==k))}>{SERVICE_LABELS[lang][k as keyof typeof SERVICE_LABELS.en]||k} ×</Chip>)}
                </Chips></div>}
            </div> : <>
        <p style={{...hint,marginBottom:12}}>{caregiver?c.offerHint:c.needsHint}</p>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:7}}>
            {CARE_DETAILS.map(k=><Card key={k} on={data.careDetails.includes(k)} onClick={()=>set('careDetails',toggle(data.careDetails,k))}
                icon={k} title={CARE_CARDS[lang][k][0]} sub={caregiver?CARE_CARDS_CG[lang][k]:CARE_CARDS[lang][k][1]}/>)}
        </div>
        {(data.legacyPreserved||[]).length>0&&<div style={{background:'#E4F4EF',borderRadius:16,padding:'10px 12px',marginTop:10}}>
            <Chips>{data.legacyPreserved.map(k=><Chip key={k} on onClick={()=>set('legacyPreserved',data.legacyPreserved.filter(x=>x!==k))}>{SERVICE_LABELS[lang][k as keyof typeof SERVICE_LABELS.en]||k} ×</Chip>)}</Chips>
            <p style={hint}>{c.onFile}</p></div>}
        <h2 style={{fontFamily:'Comfortaa, sans-serif',fontSize:18,color:G,margin:'18px 0 2px'}}>{c.explore}</h2>
        <p style={{...hint,marginBottom:9}}>{c.exploreHint}</p>
        <div style={{display:'grid',gap:7}}>
            {EXPLORE_INTERESTS.map(k=><Card key={k} peach icon={k} on={data.exploreInterests.includes(k)} onClick={()=>set('exploreInterests',toggle(data.exploreInterests,k))}
                title={(caregiver?c.exploreCg:c.exploreCards)[k][0]} sub={(caregiver?c.exploreCg:c.exploreCards)[k][1]}/>)}
        </div></>}
    </>);

    const kids=(<>
        <Title>{t.kidsTitle}</Title><p style={{...hint,marginBottom:10}}>{t.kidsHint}</p>
        {data.kids.map((k,i)=>(<div key={k.id} style={{background:'#fff',border:'1.5px solid #CFE6DC',borderRadius:22,padding:'2px 13px 13px',marginBottom:10}}>
            <label style={label}>{t.childName}</label>
            <input style={input} value={k.firstName} onChange={e=>set('kids',data.kids.map((x,j)=>j===i?{...x,firstName:e.target.value}:x))}/>
            <div style={{display:'flex',gap:10}}>
                <div style={{flex:1}}><label style={label}>{t.birthMonth}</label>
                    <select style={input} value={k.month} onChange={e=>set('kids',data.kids.map((x,j)=>j===i?{...x,month:e.target.value}:x))}>
                    <option value="">—</option>{Array.from({length:12},(_,m)=><option key={m+1} value={m+1}>{m+1}</option>)}</select></div>
                <div style={{flex:1}}><label style={label}>{t.birthYear}</label>
                    <select style={input} value={k.birthYear} onChange={e=>set('kids',data.kids.map((x,j)=>j===i?{...x,birthYear:e.target.value}:x))}>
                    <option value="">—</option>{Array.from({length:19},(_,y)=>{const v=new Date().getFullYear()-y;return <option key={v} value={v}>{v}</option>;})}</select></div>
            </div>
            {!k.existing&&<button type="button" onClick={()=>set('kids',data.kids.filter((_,j)=>j!==i))}
                style={{background:'none',border:'none',color:'#9C4A1F',fontWeight:700,cursor:'pointer',padding:'10px 0 0',fontFamily:'Inter, sans-serif'}}>{t.remove}</button>}
        </div>))}
        <button type="button" onClick={()=>set('kids',[...data.kids,{id:crypto.randomUUID(),firstName:'',birthYear:'',month:''}])}
            style={{width:'100%',minHeight:48,borderRadius:16,border:`1.5px dashed ${BD}`,background:'#fff',color:G,fontFamily:'Inter, sans-serif',fontWeight:700,cursor:'pointer'}}>+ {t.addChild}</button>
        <div style={{marginTop:14}}><Chips><Chip on={data.expecting} onClick={()=>set('expecting',!data.expecting)}>{c.expecting}</Chip></Chips>
        {data.expecting&&<><label style={label}>{c.expectingWhen}</label>
            <select style={input} value={data.expectingTiming} onChange={e=>set('expectingTiming',e.target.value)}>
                <option value="">{c.expectingNone}</option>
                {EXPECTING_TIMING.map(v=><option key={v} value={v}>{lang==='es'?EXPECTING_TIMING_ES[v]:v}</option>)}</select></>}</div>
        <div style={{background:'#E4F4EF',borderRadius:18,padding:'12px 14px',marginTop:14}}><p style={{...hint,margin:0,color:INK}}>{c.kidsSafety}</p></div>
    </>);

    const experience=(<>
        <Title>{t.experience}</Title>
        <label style={label}>{t.ages}</label>
        <Chips>{AGE_GROUPS_ONB.map(a=><Chip key={a} on={data.ageGroups.includes(a)} onClick={()=>set('ageGroups',toggle(data.ageGroups,a))}>{t.ageLabels[a]}</Chip>)}</Chips>
        <label style={label}>{t.years}</label>
        <Chips>{YEARS_ONB.map(y=><Chip key={y} on={data.yearsExperience===y} onClick={()=>set('yearsExperience',data.yearsExperience===y?'':y)}>{y}</Chip>)}</Chips>
        <label style={label}>{t.bio}</label>
        <textarea style={{...input,minHeight:92,resize:'vertical'}} maxLength={800} value={data.bio} onChange={e=>set('bio',e.target.value)}/>
        <p style={hint}>{t.bioHint}</p>
        <label style={label}>{t.rate}</label>
        <input style={input} value={data.hourlyRate} inputMode="numeric" placeholder="$" onChange={e=>set('hourlyRate',e.target.value.replace(/[^0-9]/g,''))}/>
        <p style={hint}>{c.rateHint}</p>
        <label style={label}>{t.languages}</label>
        <Chips>{LANGUAGES_ONB.map(l=><Chip key={l} on={data.languages.includes(l)} onClick={()=>set('languages',toggle(data.languages,l))}>{l}</Chip>)}</Chips>
    </>);

    const days=(<>
        <Title>{t.daysTitle}</Title><p style={hint}>{t.daysHint}</p>
        <label style={label}>{t.days}</label>
        <div style={{display:'flex',justifyContent:'space-between',gap:4}}>{DAYS.map(d=>{const on=data.days.includes(d);return (
            <button key={d} type="button" aria-pressed={on} onClick={()=>set('days',toggle(data.days,d))}
                style={{flex:1,minHeight:52,borderRadius:16,border:`1.5px solid ${on?G:BD}`,background:on?G:'#fff',color:on?'#FFFAF5':INK,cursor:'pointer',fontFamily:'Inter, sans-serif',fontWeight:700,fontSize:12.5}}>{t.dayLabels[d]}</button>);})}</div>
        <label style={label}>{t.blocks}</label>
        <Chips>{BLOCKS.map(b=><Chip key={b} on={data.blocks.includes(b)} onClick={()=>set('blocks',toggle(data.blocks,b))}>{t.blockLabels[b]}</Chip>)}</Chips>
        <div style={{background:'#E4F4EF',borderRadius:18,padding:'12px 14px',marginTop:16,display:'flex',gap:12,alignItems:'center'}}>
            <img src="/opeari-connect.webp" alt="" style={{width:64,height:64,objectFit:'contain',flex:'none'}}/>
            <p style={{...hint,margin:0,color:INK}}>{c.daysNote}</p></div>
    </>);

    const privacy=(<>
        <Title>{c.privacyTitle}</Title><p style={{...hint,marginBottom:10}}>{c.privacySub}</p>
        <Radio on={!data.appearInSearch} onClick={()=>set('appearInSearch',false)} title={c.hidden} sub={c.hiddenSub}/>
        <Radio on={data.appearInSearch} onClick={()=>set('appearInSearch',true)} title={c.visible} sub={c.visibleSub}/>
        <p style={{...hint,marginTop:12}}>{c.cgPrivacy}</p>
        <div style={{background:'#FDEEE8',borderRadius:18,padding:'12px 14px',marginTop:14,display:'flex',gap:12,alignItems:'center'}}>
            <img src="/opeari-proud.webp" alt="" style={{width:64,height:64,objectFit:'contain',flex:'none'}}/>
            <p style={{...hint,margin:0,color:INK}}>{c.privacyNote}</p></div>
    </>);

    if (o.done) {
        const later=o.done==='later';
        const steps=caregiver?c.nextStepsCg:(routeBring?[...c.nextStepsFamily].sort((a,b)=>(b[2]==='/refer-a-caretaker'?1:0)-(a[2]==='/refer-a-caretaker'?1:0)):c.nextStepsFamily);
        // Honest summary: only facts just saved, edited in the real editors.
        const savedRate=parseInt(String(data.hourlyRate).replace(/[^0-9]/g,''),10); // same parse as the save: 0/blank saved as null, never "$0/hr"
        const saved=[data.city.trim(),
            ...data.careDetails.map(k=>CARE_CARDS[lang][k as keyof typeof CARE_CARDS.en]?.[0]).filter(Boolean),
            ...data.exploreInterests.map(k=>(caregiver?c.exploreCg:c.exploreCards)[k]?.[0]).filter(Boolean),
            ...(caregiver?[data.days.length?data.days.map(d=>t.dayLabels[d as keyof typeof t.dayLabels]||d).join(', '):'',
                data.blocks.map(b=>t.blockLabels[b as keyof typeof t.blockLabels]||b).join(', '),
                Number.isFinite(savedRate)&&savedRate>0?`$${savedRate}/hr`:'', data.appearInSearch?c.discoveryOn:c.discoveryOff]
              :[data.expecting?c.expecting:''])].filter(Boolean);
        return <OnboardingLayout step={total-1} total={total} intent={data.intent}>
            <div style={{textAlign:'center'}}>
                <div style={{borderRadius:30,background:'linear-gradient(140deg,#DDF1EA,#F9E3D2 135%)',padding:'8px 0 0',overflow:'hidden'}}>
                    <img src="/pears-entering.webp" alt="" style={{width:'82%',maxHeight:190,objectFit:'contain'}}/></div>
                <h1 id="onboarding-step-title" tabIndex={-1} style={{fontFamily:'Comfortaa, sans-serif',color:G,fontSize:25,lineHeight:1.18,margin:'16px 0 7px',outline:'none'}}>{data.firstName.trim()
                    ? (lang==='es' ? (later?`Guardado para después, ${data.firstName.trim()}.`:`Ya estás dentro, ${data.firstName.trim()}. ¡Bienvenido o bienvenida a la comunidad!`)
                                   : (later?`Saved for later, ${data.firstName.trim()}.`:`You're in, ${data.firstName.trim()}. Welcome to the village!`))
                    : (later?c.laterTitle:c.finishTitle)}</h1>
                <p style={{...hint,fontSize:13.5}}>{data.city.trim() ? (lang==='es'?`Tu comunidad empieza en ${data.city.trim()}. `:`Your village starts in ${data.city.trim()}. `) : ''}{later?`${o.basicsOk?c.savedProfile:c.draftDevice} ${c.laterSub}`:c.finishSub}</p>
            </div>
            {!later&&saved.length>0&&<div style={{background:'#fff',border:'1.5px solid #CFE6DC',borderRadius:18,padding:'12px 14px',marginTop:16}}>
                <b style={{fontFamily:'Inter, sans-serif',color:'#17573F',fontSize:14}}>{c.savedTitle}</b>
                <p style={hint}>{saved.join(' · ')}</p>
                <Link to="/settings" style={{fontFamily:'Inter, sans-serif',fontSize:13,fontWeight:700,color:G}}>{c.editSettings}</Link></div>}
            {!later&&<div style={{display:'grid',gap:8,marginTop:16}}>{steps.map(([h,s,href])=>(
                <Link key={h} to={href} style={{display:'block',background:'#fff',border:'1.5px solid #CFE6DC',borderRadius:18,padding:'12px 14px',textDecoration:'none'}}>
                    <b style={{fontFamily:'Inter, sans-serif',color:'#17573F',fontSize:14}}>{h}</b>
                    <span style={{display:'block',...hint}}>{s}</span></Link>))}</div>}
            <Link to="/village" style={{display:'flex',alignItems:'center',justifyContent:'center',minHeight:51,borderRadius:999,background:G,color:'#FFFAF5',
                fontFamily:'Comfortaa, sans-serif',fontWeight:700,textDecoration:'none',marginTop:16}}>{c.goVillage}</Link>
        </OnboardingLayout>;
    }

    const screens=caregiver?[confirm,interests,experience,days,privacy]:[confirm,interests,kids];
    return <OnboardingLayout step={step} total={total} intent={data.intent}>
        <div style={{display:'flex',alignItems:'center',gap:12,height:40}}>
            {step>0?<button type="button" aria-label={t.back} onClick={o.prevStep} style={{width:36,height:36,flex:'none',border:'1.5px solid #CFE6DC',borderRadius:'50%',color:G,background:'#fff',cursor:'pointer',fontSize:18}}>‹</button>:<span style={{width:36}}/>}
            <div aria-hidden="true" style={{flex:1,display:'flex',gap:5}}>{Array.from({length:total},(_,i)=>(
                <i key={i} style={{flex:1,height:5,borderRadius:99,background:i<step?G:i===step?'#8BD7C7':'#DCEEE7'}}/>))}</div>
            <span style={{fontSize:11,fontWeight:700,color:SEC,fontFamily:'Inter, sans-serif'}}>{c.of(step+1,total)}</span>
        </div>
        {screens[step]}
        {o.saveError&&<p role="alert" style={{background:'#FDF0EA',border:'1.5px solid #F8C3B3',borderRadius:12,padding:'12px 14px',color:'#7A3B24',fontFamily:'Inter, sans-serif',fontSize:14,marginTop:16}}>{t.saveFailed}</p>}
        <div style={{position:'sticky',bottom:0,background:'#FFFAF5',padding:'12px 0 4px',marginTop:18,borderTop:'1px solid #E3EFE9'}}>
            <button type="button" disabled={!o.basicsOk||o.saving} onClick={()=>(last?o.handleFinish():o.nextStep())}
                style={{width:'100%',minHeight:51,borderRadius:999,border:'none',background:o.basicsOk?G:'#CFC8BE',color:'#FFFAF5',
                fontFamily:'Comfortaa, sans-serif',fontWeight:700,fontSize:16,cursor:o.basicsOk?'pointer':'not-allowed',boxShadow:'0 5px 14px rgba(30,107,78,.22)'}}>
                {o.saving?t.saving:last?t.finish:c.continue}</button>
            <button type="button" onClick={o.handleLater} disabled={o.saving||!data.intent}
                style={{display:'block',margin:'6px auto 0',background:'none',border:'none',color:SEC,fontFamily:'Inter, sans-serif',fontWeight:600,fontSize:13,textDecoration:'underline',textUnderlineOffset:3,cursor:'pointer',padding:8}}>{t.later}</button>
        </div>
    </OnboardingLayout>;
}
