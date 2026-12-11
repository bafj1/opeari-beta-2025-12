// Temporary availability logic tests (2026-12-11).
// Run: node scripts/test-temp-availability.mjs
// Imports the real client module (Node strips its types) and
// the real admin function, so the two Los Angeles date
// computations are proven to agree, including at the boundary
// where UTC has already rolled over.
import assert from 'node:assert'
import {
    addDays, formatRange, isCurrent, losAngelesToday, tempAvailabilityStrings, validateRange,
} from '../src/lib/tempAvailability.ts'
import { handler, losAngelesToday as adminToday } from '../netlify/functions/get-temp-availability.js'

let n = 0
const check = (name, fn) => { fn(); n++; console.log(`ok ${n} - ${name}`) }

// 2026-12-12T04:30Z is still 2026-12-11 in Los Angeles (PST).
check('Los Angeles boundary: UTC rolled over, LA has not', () => {
    const t = new Date('2026-12-12T04:30:00Z')
    assert.equal(losAngelesToday(t), '2026-12-11')
    assert.equal(adminToday(t), '2026-12-11')
})
check('Los Angeles boundary: last minute and first minute', () => {
    assert.equal(losAngelesToday(new Date('2026-12-12T07:59:00Z')), '2026-12-11')
    assert.equal(losAngelesToday(new Date('2026-12-12T08:00:00Z')), '2026-12-12')
    // Daylight time too (PDT, UTC-7).
    assert.equal(losAngelesToday(new Date('2026-07-02T06:59:00Z')), '2026-07-01')
    assert.equal(losAngelesToday(new Date('2026-07-02T07:00:00Z')), '2026-07-02')
})
check('expiry: end date today is current, yesterday is not', () => {
    assert.equal(isCurrent({ end_date: '2026-12-11' }, '2026-12-11'), true)
    assert.equal(isCurrent({ end_date: '2026-12-10' }, '2026-12-11'), false)
})

const TODAY = '2026-12-11'
const v = (s, e, note = '', rows = []) => validateRange(s, e, note, rows, TODAY)
check('valid holiday range', () => assert.equal(v('2026-12-21', '2027-01-02'), null))
check('single day, today', () => assert.equal(v(TODAY, TODAY), null))
check('underway range started yesterday', () => assert.equal(v('2026-12-10', '2026-12-14'), null))
check('missing / impossible dates', () => {
    assert.equal(v('', '2026-12-21'), 'missing')
    assert.equal(v('2026-02-31', '2026-12-21'), 'missing')
})
check('backwards', () => assert.equal(v('2026-12-21', '2026-12-20'), 'backwards'))
check('already over', () => assert.equal(v('2026-12-01', '2026-12-10'), 'alreadyOver'))
check('90 days inclusive ok, 91 not', () => {
    assert.equal(v(TODAY, addDays(TODAY, 89)), null)
    assert.equal(v(TODAY, addDays(TODAY, 90)), 'tooLong')
})
check('a year ahead ok, beyond not', () => {
    assert.equal(v(addDays(TODAY, 360), addDays(TODAY, 365)), null)
    assert.equal(v(addDays(TODAY, 360), addDays(TODAY, 366)), 'tooFarAhead')
})
check('note length', () => assert.equal(v(TODAY, TODAY, 'x'.repeat(201)), 'noteTooLong'))
check('overlap, either kind, touching ends included', () => {
    const rows = [{ start_date: '2026-12-21', end_date: '2026-12-27' }]
    assert.equal(v('2026-12-27', '2026-12-30', '', rows), 'overlap')
    assert.equal(v('2026-12-18', '2026-12-21', '', rows), 'overlap')
    assert.equal(v('2026-12-28', '2026-12-30', '', rows), null)
})
check('range formatting EN/ES, year crossing, single day', () => {
    assert.match(formatRange('2026-12-21', '2027-01-02', 'en'), /2026.*2027/)
    assert.match(formatRange('2026-12-21', '2026-12-27', 'en'), /Dec 21 – Dec 27, 2026/)
    assert.equal(formatRange('2026-12-21', '2026-12-21', 'en'), 'Dec 21, 2026')
    assert.match(formatRange('2026-12-21', '2026-12-27', 'es'), /2026/)
})
check('copy: no banned word, both languages complete', () => {
    for (const lang of ['en', 'es']) {
        const s = JSON.stringify(tempAvailabilityStrings(lang))
        assert.ok(!/\bsits?\b/i.test(s), lang)
        assert.ok(Object.values(tempAvailabilityStrings(lang).errors).every(Boolean))
    }
})

// Admin function door: fail-closed without the secret env,
// 401 on a wrong secret, 405 on writes. No database is touched.
delete process.env.NETLIFY_ADMIN_SECRET
let r = await handler({ httpMethod: 'GET', headers: { 'x-admin-secret': 'anything' } })
assert.equal(r.statusCode, 401); console.log(`ok ${++n} - admin fail-closed when secret unset`)
process.env.NETLIFY_ADMIN_SECRET = 'test-only'
r = await handler({ httpMethod: 'GET', headers: { 'x-admin-secret': 'wrong' } })
assert.equal(r.statusCode, 401); console.log(`ok ${++n} - admin 401 on wrong secret`)
r = await handler({ httpMethod: 'POST', headers: { 'x-admin-secret': 'test-only' } })
assert.equal(r.statusCode, 405); console.log(`ok ${++n} - admin read-only (405 on POST)`)

console.log(`\n${n}/${n} passed`)
