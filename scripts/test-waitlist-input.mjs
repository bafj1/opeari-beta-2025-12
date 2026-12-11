// node scripts/test-waitlist-input.mjs
import assert from 'node:assert'
import { formatUsPhone, phoneDigitsToStore, emailSuggestion } from '../src/lib/waitlistInput.ts'
const cases = [
  ['+1 (555) 014-2200','(555) 014-2200'], ['15550142200','(555) 014-2200'],
  ['+1 555-014-2200','(555) 014-2200'], ['001 555 014 2200','(555) 014-2200'],
  ['5550142200','(555) 014-2200'], ['(555) 014-2200','(555) 014-2200'],
  ['555','(555'], ['55565','(555) 65'], ['',''],
  ['+44 20 7946 0958','+44 20 7946 0958'], // international: untouched
  ['555-014-2200 x42','555-014-2200 x42'], // extension: untouched
  ['25550142200','25550142200'], // 11 digits, not US: never truncated
]
for (const [i,o] of cases) assert.equal(formatUsPhone(i), o, i)
assert.equal(phoneDigitsToStore('+1 555 014 2200'), '5550142200')
assert.equal(phoneDigitsToStore('+44 20 7946 0958'), '442079460958')
assert.equal(emailSuggestion('a@gmail.co'), 'a@gmail.com')
assert.equal(emailSuggestion('a.b@gmial.com'), 'a.b@gmail.com')
assert.equal(emailSuggestion('a@yahoo.con'), 'a@yahoo.com')
assert.equal(emailSuggestion('a@gmail.com'), null)
assert.equal(emailSuggestion('a@opeari.com'), null)
assert.equal(emailSuggestion('a@smallprovider.co'), null)
assert.equal(emailSuggestion('not-an-email'), null)
console.log(`waitlistInput: ${cases.length + 9} assertions passed`)
