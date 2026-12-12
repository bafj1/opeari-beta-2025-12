// npx esbuild scripts/test-onboarding-es-gate.mjs --bundle --platform=node --format=esm --outfile=/tmp/test-onboarding-es-gate.mjs && node /tmp/test-onboarding-es-gate.mjs
// English gate + dual-role guards (2026-12-11, verifier-strengthened).
// Behavioral: imports the real gate/model code. Static: scans ALL of
// src — a second ONB[useLang()], a lang2, a .es access, an aliased
// import, or a new inline es ternary in a gated/mixed file fails.
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { ONBOARDING_ES_REVIEWED, onboardingLang } from '../src/lib/onboardingEsGate.ts'
import { ALLERGY_UNANSWERED, memberSides, ONB, ONB2, onboardingCareColumns, onboardingCareSeed,
  onboardingExploreColumns, onboardingExploreSeed, preferencesCgWrite, sanitizeOnboardingDraft } from '../src/lib/onboardingModel.ts'
let n=0; const eq=(a,b)=>{assert.deepEqual(a,b);n++}
eq(ONBOARDING_ES_REVIEWED,false); eq(onboardingLang('es'),'en'); eq(onboardingLang('en'),'en')
eq(ONB[onboardingLang('es')].allergyNone,'No known allergies')
eq(ONB2[onboardingLang('es')].dualCareNote.startsWith('You have both'),true)
eq(ALLERGY_UNANSWERED[onboardingLang('es')],'Allergies not added yet — ask the family')
eq(typeof ONB.es.allergyNone,'string'); eq(ONB.es.allergyNone===ONB.en.allergyNone,false)
// Sides: role column UNION roles array.
eq(memberSides({role:'family',roles:['caregiver']}),{family:true,caregiver:true})
eq(memberSides({role:'parent',roles:[]}),{family:true,caregiver:false})
eq(memberSides({role:null,roles:['nanny']}),{family:false,caregiver:true})
eq(memberSides({role:'caregiver',roles:['both']}),{family:true,caregiver:true})
eq(memberSides(null),{family:false,caregiver:false})
// Dual seeding: stored shared/care_types/service_interests never seed
// the family journey (both, waitlist both, family+profile, roles
// array, FAILED profile-existence read).
const stored={role:'both',onboarding_care_interests:['birth_doula'],care_types:['nanny','pet_care']}
const blank={dual:true,careUnknown:false,details:[],preserved:[],petExplore:false}
for(const args of [
  {role:'family',member:stored,waitlist:{role:'both',service_interests:['live_in_nanny','pet_care']}},
  {role:'family',member:{...stored,role:'family'},waitlist:{role:'both',service_interests:['pet_care']}},
  {role:'family',member:{...stored,role:'family'},waitlist:null,profile:{}},
  {role:null,member:stored,waitlist:{role:'both',service_interests:['pet_care']}},
  {role:'family',member:{...stored,role:'family',roles:['caregiver']},waitlist:null},
  {role:'family',member:{...stored,role:'parent',roles:['both']},waitlist:null},
  {role:'family',member:{...stored,role:'family'},waitlist:null,profile:null,profileReadFailed:true},
  {role:null,member:{...stored,role:'family'},waitlist:null,profileReadFailed:true},
]) eq(onboardingCareSeed(args),blank)
eq(onboardingCareSeed({role:'family',member:null,waitlist:{role:'family',service_interests:['nanny']},memberReadFailed:true}),
   {dual:true,careUnknown:true,details:[],preserved:[],petExplore:false})
let c=onboardingCareSeed({role:'caregiver',member:stored,waitlist:{role:'both'},
  profile:{service_interests:['live_in_nanny'],service_type:null,arrangement_types:[]}})
eq(c.dual,true); eq(c.details,['live_in_nanny'])
c=onboardingCareSeed({role:'caregiver',member:{...stored,role:'caregiver',roles:['parent']},
  profile:{service_interests:['live_in_nanny'],arrangement_types:[]}})
eq(c.dual,true); eq(c.details,['live_in_nanny'])
eq(onboardingCareSeed({role:'caregiver',member:{role:'caregiver'},profile:null,profileReadFailed:true}).dual,false)
c=onboardingCareSeed({role:'family',member:{role:'family',onboarding_care_interests:['birth_doula'],care_types:['nanny','pet_care']},waitlist:null})
eq(c,{dual:false,careUnknown:false,details:['birth_doula'],preserved:['nanny'],petExplore:true})
c=onboardingCareSeed({role:'family',member:{role:'family',care_types:[]},waitlist:{role:'family',service_interests:['live_in_nanny']}})
eq(c.details,['live_in_nanny']); eq(c.dual,false)
c=onboardingCareSeed({role:'caregiver',member:{role:'caregiver',onboarding_care_interests:['birth_doula']},
  profile:{service_interests:['nanny'],arrangement_types:['full_time_nanny']}})
eq(c.dual,false); eq(c.details,['full_time_nanny','birth_doula'])
// Dual save: shared never written; blank erases nothing; one explicit
// pick UNIONS onto stored care_types verbatim, never replaces them.
eq(onboardingCareColumns({dual:true,caregiver:false,details:[],preserved:[],storedCareTypes:['nanny']}),{})
eq(onboardingCareColumns({dual:true,caregiver:false,details:['birth_doula'],preserved:[],storedCareTypes:['nanny','pet_care','old_slug']}),
   {care_types:['nanny','pet_care','old_slug','birth_doula']})
eq(onboardingCareColumns({dual:true,caregiver:false,details:['full_time_nanny'],preserved:[],storedCareTypes:['nanny']}),{care_types:['nanny']})
eq(onboardingCareColumns({dual:true,caregiver:false,details:['birth_doula'],preserved:[]}),{care_types:['birth_doula']})
eq(onboardingCareColumns({dual:true,caregiver:true,details:['birth_doula'],preserved:[],storedCareTypes:['nanny']}),{})
eq(onboardingCareColumns({dual:true,caregiver:false,details:['birth_doula'],preserved:[],careUnknown:true}),{})
eq(onboardingCareColumns({dual:false,caregiver:false,details:['birth_doula'],preserved:['nanny']}),
   {onboarding_care_interests:['birth_doula'],care_types:['nanny','birth_doula']})
eq(onboardingCareColumns({dual:false,caregiver:true,details:[],preserved:[]}),{onboarding_care_interests:[]})
// Explore: dual seeds no stored (pet included), blank omits, picks union.
eq(onboardingExploreSeed({dual:true,petExplore:true,member:{explore_interests:['pet_care'],nanny_share_interest:true}}),[])
eq(onboardingExploreSeed({dual:false,petExplore:true,member:{explore_interests:['pet_care']}}),['pet_care'])
eq(onboardingExploreSeed({dual:false,petExplore:true,member:{explore_interests:[],nanny_share_interest:true}}),['nanny_share','pet_care'])
eq(onboardingExploreColumns({dual:true,explore:[],storedExplore:['pet_care']}),{})
eq(onboardingExploreColumns({dual:true,explore:['travel_vacation'],storedExplore:['pet_care'],storedNannyShare:true}),
   {explore_interests:['pet_care','nanny_share','travel_vacation'],nanny_share_interest:true})
eq(onboardingExploreColumns({dual:true,explore:['pet_care'],careUnknown:true}),{})
eq(onboardingExploreColumns({dual:false,explore:[],storedExplore:['pet_care']}),{explore_interests:[],nanny_share_interest:false})
// Device draft: care/explore restore only under a matching stamp.
const seed={careDetails:[],legacyPreserved:[],exploreInterests:[]}
const draft={firstName:'Dua',intent:'family',careDetails:['birth_doula','bogus'],legacyPreserved:['nanny','x'],exploreInterests:['pet_care']}
for(const d of [draft,{...draft,_careContext:{dual:false,intent:'family'}},{...draft,_careContext:{dual:true,intent:'caregiver'}}]){
  const r=sanitizeOnboardingDraft(d,{dual:true,role:'family',seed})
  eq([r.firstName,r.careDetails,r.legacyPreserved,r.exploreInterests,'_careContext' in r],['Dua',[],[],[],false])}
let r=sanitizeOnboardingDraft({...draft,_careContext:{dual:true,intent:'family'}},{dual:true,role:'family',seed})
eq([r.careDetails,r.legacyPreserved,r.exploreInterests],[['birth_doula'],['nanny'],['pet_care']])
r=sanitizeOnboardingDraft({...draft,_careContext:{dual:false,intent:'family'}},{dual:false,role:null,seed})
eq(r.careDetails,['birth_doula'])
eq(onboardingCareColumns({dual:true,caregiver:false,details:r.careDetails,preserved:[],storedCareTypes:['nanny']}),{care_types:['nanny','birth_doula']})
eq(sanitizeOnboardingDraft('junk',{dual:true,role:'family',seed}),{})
eq(sanitizeOnboardingDraft(null,{dual:false,role:null,seed}),{})
eq(preferencesCgWrite({cg:true,fam:true,hasProfile:false}),'none')
eq(preferencesCgWrite({cg:true,fam:true,hasProfile:true}),'update')
eq(preferencesCgWrite({cg:true,fam:false,hasProfile:false}),'upsert')
eq(preferencesCgWrite({cg:false,fam:true,hasProfile:false}),'none')
// Static reachability over ALL of src. Run from repo root.
const src=p=>fs.readFileSync(p,'utf8')
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):[path.join(d,e.name)])
const files=walk('src').filter(p=>/\.(ts|tsx)$/.test(p))
const DICTS=['ONB','ONB2','CARE_CARDS','CARE_CARDS_CG','SERVICE_LABELS','ALLERGY_UNANSWERED','PASSWORD_SET_SIGN_IN']
const DEFS=new Set(['src/lib/onboardingModel.ts','src/components/onboarding/OnboardingTypes.ts','src/lib/auth/changePassword.ts'])
const GATED={'src/components/onboarding/OnboardingWizard.tsx':'lang','src/components/onboarding/OnboardingLayout.tsx':'lang',
  'src/components/care-needs/SafetyMinimumPrompt.tsx':'lang','src/components/Settings/PreferencesPanel.tsx':'lang',
  'src/pages/Dashboard.tsx':'resumeLang'}
const violations=[]
for(const p of files){
  const s=src(p)
  if(!DEFS.has(p)){
    for(const d of DICTS){
      if(new RegExp(`\\b${d}(\\.es\\b|\\[\\s*['"]es['"]\\s*\\]|\\s+as\\s+\\w+)`).test(s)) violations.push(`${p}: ${d} .es/alias`)
      for(const m of s.matchAll(new RegExp(`\\b${d}\\[([^\\]]+)\\]`,'g'))){
        const idx=m[1].trim()
        if(!(/^onboardingLang\((lang|useLang\(\))\)$/.test(idx)||(idx==='lang'&&GATED[p]==='lang'))) violations.push(`${p}: ${d}[${idx}]`)
      }
    }
    for(const line of s.split('\n'))
      if(/EXPECTING_TIMING_ES\[|\.textEs\b/.test(line)&&!(GATED[p]==='lang'&&/lang\s*===\s*'es'/.test(line)))
        violations.push(`${p}: ES-only off gated line: ${line.trim().slice(0,70)}`)
  }
  if(GATED[p]){
    const v=GATED[p]
    if((s.match(/useLang\(\)/g)||[]).length!==(s.match(/onboardingLang\(useLang\(\)\)/g)||[]).length) violations.push(`${p}: ungated useLang()`)
    if(/useLangHint|strings\(/.test(s)) violations.push(`${p}: useLangHint/strings in gated file`)
    if(!new RegExp(`const ${v}\\s*=\\s*onboardingLang\\(useLang\\(\\)\\)`).test(s)) violations.push(`${p}: gated ${v} missing`)
    for(const m of s.matchAll(/(\w+)\s*===\s*'es'/g)) if(m[1]!==v) violations.push(`${p}: inline ${m[1]}==='es'`)
    if(/'es'\s*===/.test(s)) violations.push(`${p}: reversed es ternary`)
  }
}
eq(violations,[])
// Mixed files: inline es count snapshotted; a NEW one fails until reviewed.
for(const [p,cnt] of [['src/components/care-needs/CareNeedForm.tsx',0],['src/pages/PlanSit.tsx',0],
    ['src/components/sits/CareBrief.tsx',2],['src/components/auth/ForcePasswordChange.tsx',1],
    ['src/components/Settings/AccountPanel.tsx',0],['src/pages/UpdatePassword.tsx',0]])
  eq((src(p).match(/===\s*'es'/g)||[]).length,cnt)
eq(src('src/pages/UpdatePassword.tsx').includes('PASSWORD_SET_SIGN_IN.en'),true)
eq(/\blang\b/.test(src('src/pages/Dashboard.tsx').replace(/resumeLang|useLang|onboardingLang/g,'').replace(/\/\/.*/g,'')),false)
eq(src('src/lib/i18n.ts').includes('onboardingLang'),false)
eq(src('src/pages/PlanSit.tsx').includes('strings(lang).needKind'),true)
eq(src('src/components/sits/CareBrief.tsx').includes('strings(lang).careBrief'),true)
eq(files.filter(p=>!p.includes('onboarding/steps/')&&/onboarding\/steps\/|from '\.\/steps\//.test(src(p))),[])
eq(files.filter(p=>p.includes('onboarding/steps/')&&/useLang|strings\(|onboardingModel/.test(src(p))),[])
eq(files.filter(p=>/nominatim/i.test(src(p).replace(/^\s*\/\/.*$/gm,''))),['src/lib/matches.ts'])
const u=src('src/components/onboarding/useOnboarding.ts')
eq((u.match(/caregiver_profiles'\)\.upsert/g)||[]).length,1)
eq(u.includes("if (caregiver && !profileReadFailed.current)"),true)
eq(u.includes("member?.role === 'both' ? 'family'"),true)
eq(u.includes('profileReadFailed.current = !!r.error'),true)
eq(u.includes('memberReadFailed: !!memberErr'),true)
eq(u.includes('_careContext: { dual: dualRole.current, intent: data.intent }'),true)
eq(u.includes('storedCareTypes: storedCare.current.careTypes'),true)
const pp=src('src/components/Settings/PreferencesPanel.tsx')
eq(pp.includes('if(pErr) return;'),true); eq(pp.includes('memberSides(m)'),true)
const con=src('netlify/functions/get-match-console.js')
eq(con.includes('role, roles,'),true); eq(con.includes('!profilesErr'),true)
console.log(`es-gate/dual ${n}/${n}`)
