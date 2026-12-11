// node --experimental-strip-types scripts/test-phone-zip.mjs  (or tsx)
import assert from 'node:assert'
import { formatUsPhone, phoneDigitsToStore } from '../src/lib/waitlistInput.ts'
let n=0; const eq=(a,b)=>{assert.equal(a,b);n++}
for(const i of ['+15550142200','+1 555 014 2200','1-555-014-2200','(555) 014-2200','555.014.2200','555 014 2200','5550142200']){
  eq(formatUsPhone(i),'(555) 014-2200'); eq(phoneDigitsToStore(i),'5550142200')}
eq(formatUsPhone('55501'),'(555) 01'); eq(formatUsPhone('+44 20 7946 0958'),'+44 20 7946 0958')
console.log(`phone ${n}/${n}`)
