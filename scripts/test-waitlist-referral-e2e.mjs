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

async function scenario(query = '') {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' })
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
// F: the 16px touch floor beats select.time-select's 14px.
{
  const { ctx, page } = await scenario()
  const px = await page.evaluate(() => {
    const s = document.createElement('select'); s.className = 'time-select'; document.body.append(s)
    return { coarse: matchMedia('(pointer: coarse)').matches, size: parseFloat(getComputedStyle(s).fontSize) }
  })
  ok(px.coarse, 'coarse pointer emulated'); ok(px.size >= 16, `time-select ${px.size}px`)
  console.log('F time-select', JSON.stringify(px))
  await ctx.close()
}
await browser.close(); server.close()
console.log(`waitlist referral e2e: ${n} assertions passed`)
