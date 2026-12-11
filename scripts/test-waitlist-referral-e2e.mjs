// Intercepted waitlist referral tests (verifier defects, 2026-12-10).
// No production anything: build first against a fake Supabase URL,
//   VITE_SUPABASE_URL=https://fake.supabase.co VITE_SUPABASE_ANON_KEY=fake npm run build
// then `node scripts/test-waitlist-referral-e2e.mjs`. Every request
// leaving localhost is intercepted here; inserts are captured, not sent.
import assert from 'node:assert'
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { chromium } from '@playwright/test'

const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.jpg':'image/jpeg', '.json':'application/json', '.ico':'image/x-icon', '.woff2':'font/woff2' }
const server = http.createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  try {
    const body = await readFile(join('dist', path))
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' }); res.end(body)
  } catch {
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(await readFile('dist/index.html'))
  }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch()
let n = 0
const eq = (a, b, m) => { assert.equal(a, b, m); n++ }
const ok = (a, m) => { assert.ok(a, m); n++ }

async function scenario(query = '', touch = true) {
  const ctx = await browser.newContext(touch ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' } : { viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  const seen = { inserts: [], rpcs: [], functions: [] }
  await page.route('**/*', async route => {
    const url = route.request().url()
    if (url.startsWith(base) && !url.includes('/.netlify/')) return route.continue()
    if (url.includes('/.netlify/functions/')) {
      seen.functions.push({ url, body: route.request().postDataJSON?.() })
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
    }
    if (url.includes('fake.supabase.co')) {
      const name = url.split('/rpc/')[1]
      if (name) {
        seen.rpcs.push(name)
        const body = name === 'resolve_referral_code' ? [{ kind: 'member', member_id: '11111111-1111-1111-1111-111111111111', waitlist_id: null, display: 'Ref R.' }]
          : name === 'resolve_family_referral_link' ? { valid: true, display: 'Care C.', attribution_choice: 'first_name_initial' }
          : name === 'get_waitlist_count' ? 42 : null
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      }
      if (url.includes('/rest/v1/waitlist') && route.request().method() === 'POST') {
        seen.inserts.push(route.request().postDataJSON())
        return route.fulfill({ status: 201, contentType: 'application/json', body: '[]' })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    }
    return route.abort()
  })
  await page.goto(`${base}/waitlist${query}`)
  await page.locator('#firstName').waitFor()
  return { ctx, page, seen }
}
async function toStep3(page, email, phone) {
  await page.fill('#firstName', 'Testy'); await page.fill('#lastName', 'Pear')
  await page.fill('#email', email); await page.fill('#zipCode', '90266')
  if (phone) { await page.locator('#phone').pressSequentially(phone); eq(await page.locator('#phone').inputValue(), phone, 'typed phone left as typed') }
  await page.locator('input[name=role][value=family]').check({ force: true })
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.selectOption('#urgency', 'exploring')
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.locator('#referralSource').waitFor()
}
const next = page => page.getByRole('button', { name: 'Next', exact: true }).click()
const back = page => page.getByRole('button', { name: 'Back', exact: true }).click()
const codeBox = page => page.locator('label', { hasText: 'I have a referral code' }).locator('input[type=checkbox]')
const skipBtn = page => page.getByRole('button', { name: 'Skip for now and join' })
async function shot(page, name) {
  if (!process.env.SHOT_DIR) return
  await page.evaluate(() => { const d = document.createElement('div'); d.textContent = 'TEST DATA'; d.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;background:#B3261E;color:#fff;font:bold 14px sans-serif;padding:4px 10px'; document.body.append(d) })
  await page.screenshot({ path: join(process.env.SHOT_DIR, name) })
}

// A: friend named in step 3 AND a code ticked in the pink step.
// The code field must start empty (not "Emma"), and referred_by
// must carry both. Phone typed key by key as +44.
{
  const { ctx, page, seen } = await scenario()
  await toStep3(page, 'a@example.com', '+44 20 7946 0958')
  await page.selectOption('#referralSource', 'friend')
  await page.fill('#referralName', 'Emma Example')
  await next(page)
  await codeBox(page).check()
  eq(await page.locator('#enteredReferralCode').inputValue(), '', 'code field must not inherit the friend')
  await page.fill('#enteredReferralCode', 'PEAR-1234')
  await shot(page, '08-390-friend-plus-code.png')
  await page.getByRole('button', { name: 'Join the waitlist' }).click()
  await page.waitForTimeout(600)
  eq(seen.inserts.length, 1); const r = seen.inserts[0]
  eq(r.referred_by, 'Emma Example (referral code: PEAR-1234)')
  eq(r.hear_about_us, 'friend'); eq(r.phone, '+442079460958')
  console.log('A friend+code', JSON.stringify({ referred_by: r.referred_by, phone: r.phone }))
  await ctx.close()
}
// B: code chosen in step 3, then Back and a different source.
// No stale tick, no code field, Skip back, nothing submitted.
{
  const { ctx, page, seen } = await scenario()
  await toStep3(page, 'b@example.com')
  await page.selectOption('#referralSource', 'referral_code')
  await next(page)
  ok(await codeBox(page).isChecked()); ok(await codeBox(page).isDisabled())
  await page.fill('#enteredReferralCode', 'PEAR-1234')
  await back(page)
  await page.selectOption('#referralSource', 'tiktok')
  await next(page)
  eq(await codeBox(page).isChecked(), false, 'stale hasCode')
  eq(await page.locator('#enteredReferralCode').count(), 0)
  ok(await skipBtn(page).isVisible())
  await skipBtn(page).click(); await page.waitForTimeout(600)
  eq(seen.inserts[0].referred_by, null); eq(seen.inserts[0].hear_about_us, 'tiktok')
  eq(seen.inserts[0].connection_type, null); eq(seen.inserts[0].needs_personal_review, false)
  console.log('B back-change-source', JSON.stringify(seen.inserts[0].referred_by))
  await ctx.close()
}
// C: resolved ?ref= arrives ticked with its code, resolution stored.
{
  const { ctx, page, seen } = await scenario('?ref=PEAR-9999')
  await toStep3(page, 'c@example.com')
  eq(await page.locator('#referralSource').inputValue(), 'referral_code')
  await next(page)
  ok(await codeBox(page).isChecked())
  eq(await page.locator('#enteredReferralCode').inputValue(), 'PEAR-9999')
  await page.getByRole('button', { name: 'Join the waitlist' }).click()
  await page.waitForTimeout(600)
  eq(seen.inserts[0].referred_by, 'Ref R.')
  eq(seen.inserts[0].referrer_display, 'Ref R.')
  console.log('C ?ref= resolved', JSON.stringify(seen.inserts[0].referred_by))
  await ctx.close()
}
// D: resolved ?ref= detached by changing the source — no stale
// tick, no code, no referrer ids on the row.
{
  const { ctx, page, seen } = await scenario('?ref=PEAR-9999')
  await toStep3(page, 'd@example.com')
  await page.selectOption('#referralSource', 'tiktok')
  await next(page)
  eq(await codeBox(page).isChecked(), false)
  ok(await skipBtn(page).isVisible())
  await skipBtn(page).click(); await page.waitForTimeout(600)
  eq(seen.inserts[0].referred_by, null)
  eq('referrer_member_id' in seen.inserts[0], false)
  console.log('D ?ref= detached ok')
  await ctx.close()
}
// E: ?ft= token — no code box at all, and Skip must be there.
{
  const { ctx, page, seen } = await scenario('?ft=test-token')
  await toStep3(page, 'e@example.com')
  await next(page)
  eq(await codeBox(page).count(), 0, 'ft gets no code box')
  ok(await skipBtn(page).isVisible(), 'ft must keep Skip')
  await shot(page, '09-390-ft-skip-visible.png')
  await skipBtn(page).click(); await page.waitForTimeout(700)
  eq(seen.inserts[0].referred_by, 'Care C.')
  eq(seen.inserts[0].connection_type, null); eq(seen.inserts[0].needs_personal_review, false)
  ok(seen.rpcs.includes('stamp_family_referral_attribution'), 'vouch stamped server-side')
  console.log('E ?ft= skip', JSON.stringify(seen.rpcs))
  await ctx.close()
}
// F: the 16px touch floor beats React INLINE styles too (second
// verifier: an ordinary rule loses to inline, so InviteFamilyCard
// 13.5px / AccountPanel+KidsPanel+ThirdAdultPrompt 14px / Explore
// 13px / TimePicker 15px stayed under 16 and iOS still zoomed).
// Those panels need an authenticated session, so their exact inline
// sizes/shapes are replicated here; the waitlist itself is measured
// for real, at 320px, for computed size and horizontal overflow.
// Also: "ext. 123" typed key by key into the real phone field.
{
  const { ctx, page } = await scenario()
  await page.setViewportSize({ width: 320, height: 844 })
  await page.locator('#phone').pressSequentially('5550142200 ext. 123')
  eq(await page.locator('#phone').inputValue(), '(555) 014-2200 ext. 123', 'typed ext. kept, not concatenated')
  const m = await page.evaluate(() => {
    const visible = [...document.querySelectorAll('input,select,textarea')]
      .filter(e => e.offsetParent && !['checkbox','radio','range','file','hidden'].includes(e.type))
    const real = { fields: visible.length, min: Math.min(...visible.map(e => parseFloat(getComputedStyle(e).fontSize))),
      scrollW: document.documentElement.scrollWidth, innerW: innerWidth }
    const card = document.createElement('div')
    card.style.cssText = 'width:100%;box-sizing:border-box;padding:24px'
    card.innerHTML = `
      <input data-k="invite13.5" style="width:100%;box-sizing:border-box;font-size:13.5px;padding:10px 12px">
      <input data-k="account14" style="width:100%;box-sizing:border-box;font-size:14px;padding:10px 12px">
      <textarea data-k="kids14" style="width:100%;box-sizing:border-box;font-size:14px;padding:10px 12px"></textarea>
      <select data-k="explore13" style="font-size:13px;padding:9px 14px;max-width:100%"><option>Any language</option></select>
      <select data-k="time-select" class="time-select"><option>9:00</option></select>
      <div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
        <select data-k="timepicker15" style="padding:9px 6px;font-size:15px;width:auto"><option>12</option></select>
        <select style="padding:9px 6px;font-size:15px;width:auto"><option>45</option></select>
        <button style="padding:9px 12px;font-size:14px">AM</button><button style="padding:9px 12px;font-size:14px">PM</button>
      </div>
      <input data-k="checkbox" type="checkbox" style="font-size:13px">
      <input data-k="range" type="range" style="font-size:13px">`
    document.body.append(card)
    const sizes = Object.fromEntries([...card.querySelectorAll('[data-k]')]
      .map(e => [e.dataset.k, parseFloat(getComputedStyle(e).fontSize)]))
    return { coarse: matchMedia('(pointer: coarse)').matches, real, sizes,
      afterScrollW: document.documentElement.scrollWidth }
  })
  ok(m.coarse, 'coarse pointer emulated')
  ok(m.real.fields > 0 && m.real.min >= 16, `real waitlist fields min ${m.real.min}px`)
  ok(m.real.scrollW <= m.real.innerW, `waitlist 320 overflow ${m.real.scrollW}>${m.real.innerW}`)
  for (const k of ['invite13.5','account14','kids14','explore13','time-select','timepicker15'])
    ok(m.sizes[k] >= 16, `${k} computed ${m.sizes[k]}px`)
  eq(m.sizes.checkbox, 13, 'checkbox excluded'); eq(m.sizes.range, 13, 'range excluded')
  ok(m.afterScrollW <= 320, `16px fields overflow 320: ${m.afterScrollW}`)
  console.log('F 16px floor', JSON.stringify(m))
  await ctx.close()
  // Desktop (fine pointer) keeps its designed inline size.
  const d = await scenario('', false)
  const desk = await d.page.evaluate(() => {
    const i = document.createElement('input'); i.style.fontSize = '13.5px'; document.body.append(i)
    return { coarse: matchMedia('(pointer: coarse)').matches, size: parseFloat(getComputedStyle(i).fontSize) }
  })
  eq(desk.coarse, false); eq(desk.size, 13.5, 'desktop untouched')
  console.log('F desktop', JSON.stringify(desk))
  await d.ctx.close()
}

// G: extension markers typed key by key into the real field
// (third verifier: full word, "ext:", "#123"), and the stored
// shape on an intercepted insert.
{
  const { ctx, page, seen } = await scenario()
  for (const [typed, shown] of [['5550142200 extension 123', '(555) 014-2200 extension 123'],
                                ['5550142200 ext: 123', '(555) 014-2200 ext: 123'],
                                ['5550142200 #123', '(555) 014-2200 #123']]) {
    await page.fill('#phone', '')
    await page.locator('#phone').pressSequentially(typed)
    eq(await page.locator('#phone').inputValue(), shown, `typed ${typed}`)
  }
  await page.fill('#firstName', 'Testy'); await page.fill('#lastName', 'Pear')
  await page.fill('#email', 'g@example.com'); await page.fill('#zipCode', '90266')
  await page.locator('input[name=role][value=family]').check({ force: true })
  await next(page); await page.selectOption('#urgency', 'exploring'); await next(page)
  await page.selectOption('#referralSource', 'tiktok'); await next(page)
  // The caregiver phone is the other field on the same helper.
  await page.locator('label', { hasText: "I have a caregiver" }).locator('input[type=checkbox]').check()
  await page.fill('#caretakerName', 'Care Example')
  await page.locator('#caretakerPhone').pressSequentially('5550142201 extension 9')
  eq(await page.locator('#caretakerPhone').inputValue(), '(555) 014-2201 extension 9')
  await page.getByRole('button', { name: 'Join the waitlist' }).click()
  await page.waitForTimeout(700)
  eq(seen.inserts[0].phone, '5550142200 x123', 'stored, never 5550142200123')
  const fn = seen.functions.find(f => f.url.includes('submit-referral'))
  ok(fn, 'submit-referral called')
  eq(fn.body.nannyPhone, '5550142201 x9', 'caregiver extension stored as x9')
  console.log('G extensions', JSON.stringify({ phone: seen.inserts[0].phone, nannyPhone: fn.body.nannyPhone }))
  await ctx.close()
}

// H: 200% root text at 320px, every step with everything opened
// (third verifier). html/body are overflow-x clip, so past the
// edge is unreachable, not scrolled. Before: body scrollWidth
// 456 — the hero's "neighborhood." spilling out of a block whose
// own box fit, which is why element rects alone missed it —
// Next at x=365, Siguiente 465, the opened pink step's
// "Anonymous" at 360 and Spanish step 4 at 412. So this measures
// element rects, TEXT ranges, and content spilling inside its
// own box, in both languages, family and caregiver, plus the
// referral pill and an error banner. Only the honeypot and
// sr-only text are exempt. What it does not prove: a field's own
// text (placeholder, a long select option) still truncates
// natively inside the control at 32px — the value is there and
// the native picker shows it, but it is not all on screen.
async function reflow(page, label) {
  const m = await page.evaluate(() => {
    const W = innerWidth, bad = []
    const vis = e => { const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0 }
    const exempt = e => (e.className + '').includes('sr-only') || (e.className + '').includes('-left-[9999px]')
    const name = e => `${e.tagName} "${(e.innerText || e.value || '').trim().replace(/\s+/g, ' ').slice(0, 50)}"`
    for (const e of document.querySelectorAll('body *')) {
      if (!vis(e) || exempt(e)) continue
      const r = e.getBoundingClientRect()
      if (r.width && r.height && (r.left < -0.5 || r.right > W + 0.5))
        bad.push(`box ${name(e)} x=${Math.round(r.left)}-${Math.round(r.right)}`)
      if (!['INPUT','SELECT','TEXTAREA','SVG','IMG','CANVAS'].includes(e.tagName)
          && e.clientWidth && e.scrollWidth > e.clientWidth + 1)
        bad.push(`spill ${name(e)} ${e.scrollWidth}>${e.clientWidth}`)
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      if (!node.textContent.trim() || !vis(node.parentElement) || exempt(node.parentElement)) continue
      const range = document.createRange(); range.selectNodeContents(node)
      for (const r of range.getClientRects())
        if (r.width && (r.left < -0.5 || r.right > W + 0.5))
          bad.push(`text "${node.textContent.trim().slice(0, 50)}" x=${Math.round(r.left)}-${Math.round(r.right)}`)
    }
    return { W, doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, bad }
  })
  eq(m.bad.length, 0, `${label}: ${m.bad.slice(0, 4).join(' | ')}`)
  ok(m.body <= m.W && m.doc <= m.W, `${label}: body ${m.body} doc ${m.doc} at ${m.W}`)
  console.log(`H ${label}`, JSON.stringify(m))
}
for (const [lang, role] of [['en', 'family'], ['es', 'family'], ['en', 'caregiver']]) {
  const { ctx, page } = await scenario()
  await page.setViewportSize({ width: 320, height: 844 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  await page.fill('#firstName', 'Testy'); await page.fill('#lastName', 'Pear')
  await page.fill('#email', 'h@example.com'); await page.fill('#zipCode', '90266')
  await page.locator(`input[name=role][value=${role}]`).check({ force: true })
  if (lang === 'es') await page.locator('input[name=preferredLanguage][value=es]').check({ force: true })
  const go = () => page.locator('button').filter({ hasText: lang === 'es' ? /^Siguiente$/ : /^Next$/ }).click({ force: true })
  await reflow(page, `${lang}/${role} step1`)
  await go(); await page.locator('#urgency').waitFor()
  for (const c of await page.locator('input[type=checkbox]').all()) await c.check({ force: true })
  await page.fill('#travelZip', '10001'); await page.selectOption('#urgency', 'exploring')
  await page.waitForTimeout(150)
  await reflow(page, `${lang}/${role} step2 opened`)
  await go(); await page.locator('#referralSource').waitFor()
  await page.selectOption('#referralSource', 'facebook')
  await page.getByRole('button', { name: /Instagram/ }).click({ force: true })
  await page.waitForTimeout(150)
  await reflow(page, `${lang}/${role} step3 opened`)
  await go(); await page.waitForTimeout(250)
  await reflow(page, `${lang}/${role} step4 closed`)
  for (const c of await page.locator('input[type=checkbox]').all()) await c.check({ force: true })
  await page.waitForTimeout(300)
  await reflow(page, `${lang}/${role} step4 ALL opened`)
  if (lang === 'en' && role === 'family') {
    await page.locator('label', { hasText: 'Anonymous' }).scrollIntoViewIfNeeded()
    await shot(page, '10-320-200pct-pink-open.png')
    // Same opened state, same 200%, the other widths — including
    // the two-column desktop grid, whose rem gap doubles too.
    for (const w of [360, 390, 768, 1024, 1280]) {
      await page.setViewportSize({ width: w, height: 900 })
      await page.waitForTimeout(150)
      await reflow(page, `en/family step4 ALL opened at ${w}`)
    }
  }
  await ctx.close()
}
{ // referral pill + error banner at the same size
  const { ctx, page } = await scenario('?ref=PEAR-9999')
  await page.setViewportSize({ width: 320, height: 844 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  await page.waitForTimeout(300)
  await page.locator('button').filter({ hasText: /^Next$/ }).click({ force: true })
  await page.waitForTimeout(200)
  ok(await page.locator('[role=alert]').first().isVisible(), 'error banner shown')
  await reflow(page, 'en ?ref= pill + error')
  await ctx.close()
}

// I: the success/share screen the H suite never opened (fourth
// verifier): at 200% root text "Copy Link" was clipped past
// 320/360px and spilled its card at 390-430 — rem horizontal
// padding doubling around a whitespace-nowrap button. Real
// intercepted submits, both languages (the intercepted
// confirmation email also shows the failed-email pill), Copy
// and Copied states, every failing width plus 480.
for (const lang of ['en', 'es']) {
  const { ctx, page, seen } = await scenario()
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } }) })
  await page.fill('#firstName', 'Testy'); await page.fill('#lastName', 'Pear')
  await page.fill('#email', `i-${lang}@example.com`); await page.fill('#zipCode', '90266')
  await page.locator('input[name=role][value=family]').check({ force: true })
  if (lang === 'es') await page.locator('input[name=preferredLanguage][value=es]').check({ force: true })
  const go = () => page.locator('button').filter({ hasText: lang === 'es' ? /^Siguiente$/ : /^Next$/ }).click()
  await go(); await page.selectOption('#urgency', 'exploring')
  await go(); await page.selectOption('#referralSource', 'tiktok')
  await go()
  await page.getByRole('button', { name: lang === 'es' ? 'Saltar por ahora y unirme' : 'Skip for now and join' }).click()
  await page.getByRole('button', { name: 'Copy Link' }).waitFor()
  await page.waitForTimeout(300) // failed-email pill lands too
  eq(seen.inserts.length, 1, `${lang} intercepted insert`)
  ok(await page.getByText(lang === 'es' ? 'Compartir' : 'Share', { exact: true }).isVisible(), `${lang} share button`)
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  for (const w of [320, 360, 390, 412, 430, 480]) {
    await page.setViewportSize({ width: w, height: 900 })
    await page.waitForTimeout(80)
    await reflow(page, `${lang} success Copy at ${w}`)
  }
  await page.setViewportSize({ width: 320, height: 900 })
  await page.getByRole('button', { name: 'Copy Link' }).click({ force: true })
  await page.getByRole('button', { name: 'Copied Link!' }).waitFor()
  // Copied reverts after 2s, so measure the failing widths promptly.
  for (const w of [320, 360, 390, 430]) {
    await page.setViewportSize({ width: w, height: 900 })
    ok(await page.getByRole('button', { name: 'Copied Link!' }).isVisible(), `${lang} still Copied at ${w}`)
    await reflow(page, `${lang} success Copied at ${w}`)
  }
  if (lang === 'en') { await page.setViewportSize({ width: 320, height: 900 }); await page.getByRole('button', { name: /Copy|Copied/ }).scrollIntoViewIfNeeded(); await shot(page, '11-320-200pct-success.png') }
  await ctx.close()
}
await browser.close(); server.close()
console.log(`waitlist referral e2e: ${n} assertions passed`)
