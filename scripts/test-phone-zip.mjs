// npx esbuild scripts/test-phone-zip.mjs --bundle --platform=node --format=esm --outfile=/tmp/test-phone-zip.mjs && node /tmp/test-phone-zip.mjs
import assert from 'node:assert'
import { formatUsPhone, phoneDigitsToStore } from '../src/lib/waitlistInput.ts'
import { arrangementTypesFrom, careStateFrom, isPhone, mergeLegacy, normalizePhone } from '../src/lib/onboardingModel.ts'
let n=0; const eq=(a,b)=>{assert.deepEqual(a,b);n++}
for(const i of ['+15550142200','+1 555 014 2200','1-555-014-2200','(555) 014-2200','555.014.2200','555 014 2200','5550142200']){
  eq(formatUsPhone(i),'(555) 014-2200'); eq(phoneDigitsToStore(i),'5550142200'); eq(isPhone(i),true); eq(normalizePhone(i),'5550142200')}
eq(formatUsPhone('55501'),'(555) 01')
// One member-mobile rule: partial / extension / non-US never accepted.
for(const i of ['55501','555-014-2200 x42','5550142200 ext 123','+44 20 7946 0958','+61 412 345 678','']) eq(isPhone(i),false)
// Verifier defect 1: stored detail + ambiguous legacy keeps both.
let c=careStateFrom(['birth_doula'],['nanny','birth_doula']); eq(c.details,['birth_doula']); eq(c.preserved,['nanny'])
eq(mergeLegacy(c.details,c.preserved),['nanny','birth_doula'])
c=careStateFrom(['birth_doula'],['babysitting','nanny','live_in_nanny']); eq(c.preserved,['babysitting','nanny']); eq(c.details.includes('live_in_nanny'),true)
// Explained ambiguous is not a redundant chip; deselecting the card drops it.
c=careStateFrom(['part_time_nanny'],['nanny']); eq(c.preserved,[])
// Arrangement details union in visibly; extras round-trip, readers unchanged.
c=careStateFrom([],[],['full_time_nanny','long_term']); eq(c.details,['full_time_nanny'])
eq(arrangementTypesFrom(['full_time_nanny','birth_doula'],['long_term']),['full_time_nanny','long_term'])
eq(arrangementTypesFrom([],['flexible','bogus']),['flexible'])
// ZIP city: local table ONLY (2026-12-11 guard — the Nominatim
// fallback is removed, so an unknown ZIP is null/manual entry and
// no network call is ever made). Fetch is trapped to prove it.
const { cityForZip } = await import('../src/lib/zipCity.ts')
let calls=0; globalThis.fetch=async()=>{calls++; throw new Error('network forbidden')}
eq(await cityForZip('90266'),'Manhattan Beach'); eq(await cityForZip('9026'),null)
eq(await cityForZip('07030'),null); eq(await cityForZip('99999'),null); eq(await cityForZip(''),null)
eq(calls,0)
console.log(`phone/care/zip ${n}/${n}`)
