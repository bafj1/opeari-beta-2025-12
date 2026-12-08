import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'

// Build #6 (2026-12-01): /invite used to be a self-signup page —
// it validated a referral code in the browser and inserted a
// member row directly. That was the pre-gate bypass round 3
// flagged ("codes are unbound bearer tokens"), and Build #1's
// gate made it a silent dead end: the auth account was created,
// the member insert was refused, and the person landed on the
// awaiting-approval screen with no waitlist row for Breada to
// approve.
//
// The referral process Breada settled on instead: every referral
// link lands on the WAITLIST with the referrer attached
// (Waitlist resolves ?ref= server-side and stamps the row), the
// referred row sits at the top of her review queue, and her
// one-tap approval creates the account. This page now exists
// only so links already shared keep working — it carries the
// code across to the waitlist and steps aside.
export default function Invite() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const code = searchParams.get('code') || searchParams.get('ref')

  useEffect(() => {
    navigate(code ? `/waitlist?ref=${encodeURIComponent(code)}` : '/waitlist', { replace: true })
  }, [code, navigate])

  return (
    <div className="min-h-screen bg-[#fffaf5] flex items-center justify-center p-4">
      <Helmet>
        <title>Opeari - Join the Waitlist</title>
        <meta name="description" content="Join the waitlist for Opeari — a private network for coordinating care with the sitters and families you already trust. Every request is reviewed personally." />
      </Helmet>
      <div className="text-center">
        <div className="w-10 h-10 border-3 border-[#1e6b4e] border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
        <p className="text-[#1e6b4e] font-medium text-sm">Taking you to the waitlist…</p>
      </div>
    </div>
  )
}
