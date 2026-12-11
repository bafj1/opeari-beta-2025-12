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

// Second verifier: "ext." typed one keystroke at a time. "e" and
// "ex" matched no extension pattern, so they (then "t.") were
// dropped and 123 concatenated onto the main number. Every
// intermediate after the complete number is asserted, for ext.,
// ext and x, and what each finished value stores.
for (const tail of [' ext. 123', ' ext 123', ' x42', ' Ext. 123', ' ext.123']) {
  for (let i = 1; i <= tail.length; i++)
    eq(type('5550142200' + tail.slice(0, i)), '(555) 014-2200' + tail.slice(0, i), `typed ...${tail.slice(0, i)}`)
}
eq(phoneDigitsToStore(type('5550142200 ext. 123')), '5550142200 x123') // never 5550142200123
eq(phoneDigitsToStore(type('5550142200 ext 123')), '5550142200 x123')
eq(phoneDigitsToStore(type('5550142200ext123')), '5550142200 x123')
eq(phoneDigitsToStore(type('+1 5550142200 ext. 123')), '5550142200 x123')
eq(phoneDigitsToStore(type('+44 20 7946 0958 ext. 9')), '+442079460958 x9')
eq(phoneDigitsToStore(type('5550142200 X 42')), '5550142200 x42')
// A dangling marker with no digits stores just the number.
for (const tail of [' e', ' ex', ' ext', ' ext.', ' x', ' '])
  eq(phoneDigitsToStore(type('5550142200' + tail)), '5550142200', `dangling ${tail}`)
eq(phoneDigitsToStore('+1 555 014 2200 x'), '5550142200')

// Third verifier: the full word, "ext:" and "#123" were not markers
// at all, so each concatenated. Every intermediate keystroke again
// (including every prefix of "extension"), typed and pasted, US and
// international, and each dangling marker storing just the number.
for (const tail of [' extension 123', ' extension: 123', ' Extension 123',
                    ' extension123', ' ext: 123', ' ext:123', ' #123',
                    ' # 123', '#123', ' ext. #123', ' extension #123']) {
  for (let i = 1; i <= tail.length; i++)
    eq(type('5550142200' + tail.slice(0, i)), '(555) 014-2200' + tail.slice(0, i), `typed ...${tail.slice(0, i)}`)
  eq(phoneDigitsToStore(type('5550142200' + tail)), '5550142200 x123', `typed store ${tail}`) // never 5550142200123
  eq(phoneDigitsToStore('555-014-2200' + tail), '5550142200 x123', `pasted store ${tail}`)
}
eq(phoneDigitsToStore(type('+1 5550142200 extension 123')), '5550142200 x123')
eq(phoneDigitsToStore(type('+44 20 7946 0958 extension 9')), '+442079460958 x9')
eq(phoneDigitsToStore(type('+44 20 7946 0958 #9')), '+442079460958 x9')
eq(phoneDigitsToStore('+1 555 014 2200, extension 123'), '5550142200 x123')
for (const tail of [' exte', ' extens', ' extensio', ' extension', ' extension:',
                    ' extension ', ' ext:', ' #', ' # ', ' ext. #'])
  eq(phoneDigitsToStore(type('5550142200' + tail)), '5550142200', `dangling ${tail}`)

// Fourth verifier's minor forms: hyphen/colon markers, a trailing
// full stop, a dial-pause comma, and a 7-digit extension (the
// submit-referral check no longer caps extensions at 6 digits;
// its 32-char field cap bounds them). Typed key by key + pasted.
for (const tail of [' ext-123', ' extension-123', ' x-123', ' x:123', ' x: 123',
                    ' ext 123.', ' x123.', ',123', ', 123']) {
  for (let i = 1; i <= tail.length; i++)
    eq(type('5550142200' + tail.slice(0, i)), '(555) 014-2200' + tail.slice(0, i), `typed ...${tail.slice(0, i)}`)
  eq(phoneDigitsToStore(type('5550142200' + tail)), '5550142200 x123', `typed store ${tail}`)
  eq(phoneDigitsToStore('555-014-2200' + tail), '5550142200 x123', `pasted store ${tail}`)
}
eq(phoneDigitsToStore('555,014'), '555014') // comma before a complete number is punctuation
eq(phoneDigitsToStore(type('+44 20 7946 0958,9')), '+442079460958 x9')
eq(phoneDigitsToStore(type('5550142200 ext 1234567')), '5550142200 x1234567')
for (const tail of [' ext-', ' x:', ','])
  eq(phoneDigitsToStore(type('5550142200' + tail)), '5550142200', `dangling ${tail}`)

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
