// node scripts/test-waitlist-input.mjs
import assert from 'node:assert'
import { formatUsPhone, phoneDigitsToStore, emailSuggestion } from '../src/lib/waitlistInput.ts'
let n = 0
const eq = (a, b, m) => { assert.equal(a, b, m); n++ }
const cases = [
  ['+1 (555) 014-2200','(555) 014-2200'], ['15550142200','(555) 014-2200'],
  ['+1 555-014-2200','(555) 014-2200'], ['001 555 014 2200','(555) 014-2200'],
  ['5550142200','(555) 014-2200'], ['(555) 014-2200','(555) 014-2200'],
  ['555','(555'], ['55565','(555) 65'], ['',''],
  ['+44 20 7946 0958','+44 20 7946 0958'], // international: untouched
  ['555-014-2200 x42','555-014-2200 x42'], // extension: untouched
  ['25550142200','25550142200'], // 11 digits, not US: never truncated
  ['+','+'], ['+1','+1'], ['+4','+4'], ['+44','+44'], ['+1 555','(555'],
]
for (const [i,o] of cases) eq(formatUsPhone(i), o, i)

// Typing is one keystroke at a time through the formatter, not a
// paste of the finished number — the verifier's case: "+44..."
// used to lose its + on the first keystroke and end up in US
// parentheses. Every intermediate value is asserted, not just
// the end.
const type = (text) => [...text].reduce((v, c) => formatUsPhone(v + c), '')
for (let i = 1; i <= '+44 20 7946 0958'.length; i++) {
  const soFar = '+44 20 7946 0958'.slice(0, i)
  eq(type(soFar), soFar, `typed ${soFar}`)
}
eq(type('+52 55 1234 5678'), '+52 55 1234 5678') // Mexico, typed
eq(type('+1 5550142200'), '(555) 014-2200')     // US +1, typed
eq(type('001 555 014 2200'), '(555) 014-2200')
eq(type('5550142200'), '(555) 014-2200')
eq(phoneDigitsToStore(type('5550142200 x42')), '5550142200 x42')

eq(phoneDigitsToStore('+1 555 014 2200'), '5550142200')
eq(phoneDigitsToStore('+44 20 7946 0958'), '+442079460958')
eq(phoneDigitsToStore('0044 20 7946 0958'), '+442079460958')
eq(phoneDigitsToStore('555-014-2200 x42'), '5550142200 x42') // never 555014220042
eq(phoneDigitsToStore('+1 555 014 2200 ext. 123'), '5550142200 x123')
eq(phoneDigitsToStore('+44 20 7946 0958 x9'), '+442079460958 x9')
eq(phoneDigitsToStore('25550142200'), '25550142200')
eq(emailSuggestion('a@gmail.co'), 'a@gmail.com')
eq(emailSuggestion('a.b@gmial.com'), 'a.b@gmail.com')
eq(emailSuggestion('a@yahoo.con'), 'a@yahoo.com')
eq(emailSuggestion('a@gmail.com'), null)
eq(emailSuggestion('a@opeari.com'), null)
eq(emailSuggestion('a@smallprovider.co'), null)
eq(emailSuggestion('not-an-email'), null)
console.log(`waitlistInput: ${n} assertions passed`)
