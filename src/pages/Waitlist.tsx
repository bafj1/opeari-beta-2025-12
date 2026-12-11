import { useState, useRef, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Helmet } from 'react-helmet-async'
import { getLangHint, setLangHint } from '../lib/i18n'
import { formatUsPhone, phoneDigitsToStore, emailSuggestion } from '../lib/waitlistInput'

const heroImg = '/opeari-waitlist.webp'

interface ResolvedReferrer {
  kind: string
  memberId: string | null
  waitlistId: string | null
  display: string
}

// Service interests (2026-12-05): the canonical values stored on
// the waitlist row. Birth doula, postpartum doula, night nurse and
// live-in nanny are live kinds (live-in added 2026-12-05); pet care
// is still interest only — the operator counts hands for it.
// Display order per Breada (2026-12-06): doula kinds first, pet
// care last; the array column leaves room to add more services
// later without a schema change.
const SERVICE_INTEREST_OPTIONS = [
  { value: 'birth_doula', en: 'Birth doula', es: 'Doula de parto' },
  { value: 'postpartum_doula', en: 'Postpartum doula', es: 'Doula posparto' },
  { value: 'night_nurse', en: 'Night nurse / overnight newborn care', es: 'Enfermera nocturna / cuidado nocturno del recién nacido' },
  { value: 'live_in_nanny', en: 'Live-in nanny', es: 'Cuidado de niños viviendo en casa' },
  { value: 'pet_care', en: 'Pet care', es: 'Cuidado de mascotas' },
]

interface FamilyReferralResolution {
  display: string | null
  choice: string | null
}

export default function Waitlist() {
  const [searchParams] = useSearchParams()
  const referredByCode = searchParams.get('ref')
  // Two-way referrals (2026-12-09): a caregiver's family-referral
  // link lands here as ?ft=<token> from the /join-family landing.
  const familyToken = searchParams.get('ft')
  // Caregiver-interest sunset (2026-12-10): a door that already
  // knows why someone came may preselect that answer
  // (?role=caregiver from the old caregiver link and the
  // caregiver CTAs). Only the form's own three values count —
  // anything else is ignored, and the visitor can always switch.
  // A valid ?lang= rides the same rule; without one, the device
  // language hint the old caregiver page honored applies here too.
  const roleParam = searchParams.get('role')
  const initialRole = roleParam === 'family' || roleParam === 'caregiver' || roleParam === 'both' ? roleParam : ''
  const langParam = searchParams.get('lang')
  const initialLanguage = langParam === 'en' || langParam === 'es' ? langParam : getLangHint()

  // Build #6: a referral link is a fact, not a claim. The code is
  // resolved server-side (resolve_referral_code) to the member or
  // waitlist person who shared it, and the resolution — not
  // anything typed into the form — is what gets attached to the
  // row Breada reviews. If the visitor edits the referral fields
  // away from the link's values, the attachment clears with them.
  const [resolvedReferrer, setResolvedReferrer] = useState<ResolvedReferrer | null>(null)
  // Two-way referrals (2026-12-09): the family-referral token's
  // resolution — ONLY the display their attribution choice permits
  // and the choice itself. The resolve never hands this client
  // the caregiver's member id or the operator snapshot (verifier
  // defect D1: a private or anonymous vouch would leak their name
  // to anyone holding the link). The vouch itself is attached to
  // the submitted row server-side, by
  // stamp_family_referral_attribution, after the insert.
  const [familyReferral, setFamilyReferral] = useState<FamilyReferralResolution | null>(null)


  // Form state
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [zipCode, setZipCode] = useState('')
  const [userType, setUserType] = useState<string>(initialRole)
  const [preferredLanguage, setPreferredLanguage] = useState<string>(initialLanguage)
  // Fix pass (Breada, Dec 1): travel interest — an optional gauge
  // for expansion. A checkbox + a US ZIP only; stored on the row,
  // read in the admin queue as demand by ZIP.
  const [travelInterest, setTravelInterest] = useState(false)
  const [travelZip, setTravelZip] = useState('')
  // Service interests (2026-12-05): the same gauge pattern as
  // travel, stored on the row and counted by the operator. Most
  // kinds listed are live (matched personally in early launch);
  // pet care is still a hand-raise only.
  const [serviceInterests, setServiceInterests] = useState<string[]>([])
  const toggleServiceInterest = (value: string) =>
    setServiceInterests(prev => prev.includes(value) ? prev.filter(v => v !== value) : [...prev, value])
  const [urgency, setUrgency] = useState('')
  const [referralSource, setReferralSource] = useState('')
  // Source detail (2026-12-08): the specific channels are now
  // first-class answers on the source question itself (tiktok /
  // instagram / facebook stored in hear_about_us — no generic
  // 'social_media' bucket anymore), so the old platform
  // sub-select is gone. This free text is the garnish on the two
  // branches where one more fact is gold: for Facebook, WHICH
  // GROUP (the recruiting map); for Other, how they found us.
  // Stored in hear_about_us_detail; null on every other branch.
  const [sourceDetail, setSourceDetail] = useState('')
  const [referralName, setReferralName] = useState('')
  // The typed referral code is its OWN state (verifier,
  // 2026-12-10). It shared referralName, so a friend named in
  // step 3 arrived in the pink step as the "code", and typing a
  // code over it destroyed the friend — one field, two facts.
  // referred_by carries both when both are given (see submit).
  const [enteredReferralCode, setEnteredReferralCode] = useState('')
  const [linkedin, setLinkedin] = useState('')
  const [instagram, setInstagram] = useState('')
  // Another profile or website (2026-12-08): one flexible URL
  // alongside LinkedIn and Instagram — a doula's own site, a
  // profile on another platform, whatever the person actually
  // uses. Optional garnish like the rest; stored in the new
  // other_profile_url column through the garnish insert only,
  // so signups never wait on its migration.
  const [otherProfile, setOtherProfile] = useState('')
  // Referral kickoff (2026-12-07): a caregiver can name a family
  // who can refer her. If she gives their email, Opeari emails
  // that family a short referral request on her behalf (the
  // waitlist trigger + send-caregiver-referral-kickoff function);
  // before this, she had to discover the referral step and find
  // the form entirely on her own. Optional garnish like the rest:
  // never validated, never blocks a signup.
  // Widened (2026-12-08): family and both signups name someone
  // who can vouch for them in the same two fields and the same
  // columns. The kickoff email still fires for caregiver rows
  // only — the trigger's WHEN clause and the function both gate
  // on role = 'caregiver' — so a family's named person is stored
  // for Breada's review and contacted by nobody automatically.
  const [referrerFamilyName, setReferrerFamilyName] = useState('')
  const [referrerFamilyEmail, setReferrerFamilyEmail] = useState('')
  // Connection step (2026-12-08): "Who's in your village?" — the
  // signup's stated connection, asked once, mid-form, and always
  // optional. Three paths, three different stores (migration
  // 20261208040000): 'referring_caretaker' ALSO creates a real
  // pending_referrals record through the submit-referral door at
  // submit time; 'known_by_member' stores the name in
  // connection_person_name (a stated connection — nobody is
  // contacted); 'no_connection_yet' sets needs_personal_review,
  // a routing flag for Breada, not a penalty. '' = skipped,
  // which is a supported answer. The caretaker fields below are
  // path (a)'s payload only; the attribution choice mirrors the
  // referral form's single control and vocabulary.
  const [recommendCaregiver, setRecommendCaregiver] = useState(false)
  // Pink step, iteration 2 (2026-12-10): three checkboxes, and a
  // field exists only while its box is ticked. "I'm new here" is
  // gone — Skip (or ticking nothing) already says that, and it
  // says it the way Skip always did here: connection_type null,
  // needs_personal_review false. Nobody is flagged for personal
  // review for declining an optional step.
  const [hasVouch, setHasVouch] = useState(false)
  const [hasCode, setHasCode] = useState(false)
  const [typoSeenFor, setTypoSeenFor] = useState('')
  const [step, setStep] = useState(1)
  const [caretakerName, setCaretakerName] = useState('')
  const [caretakerEmail, setCaretakerEmail] = useState('')
  const [caretakerPhone, setCaretakerPhone] = useState('')
  const [caretakerAttribution, setCaretakerAttribution] = useState<'first_name_initial' | 'anonymous' | 'private'>('first_name_initial')
  const [whyJoin, setWhyJoin] = useState('')
  const [honeypot, setHoneypot] = useState('')
  const [touched, setTouched] = useState({ email: false, zip: false, first: false, last: false })

  // UI state
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [queuePosition, setQueuePosition] = useState(0)
  const [generatedReferralCode, setGeneratedReferralCode] = useState('')
  const [copied, setCopied] = useState(false)
  const [emailStatus, setEmailStatus] = useState<{ sent: boolean; message?: string } | null>(null)

  const errorRef = useRef<HTMLDivElement>(null)
  const stepRef = useRef<HTMLHeadingElement>(null)
  const formCardRef = useRef<HTMLDivElement>(null)
  const firstStepRender = useRef(true)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // 'other' left this list 2026-12-08: its free text is the
  // source detail now (hear_about_us_detail), asked in the
  // detail field below — one field per answer, not two.
  const showReferralName = ['friend', 'neighbor', 'parent_group'].includes(referralSource)

  // Referral arrivals (human-lens fix, 2026-12-09): when the
  // arrival link resolved — a Build #6 code (?ref=) or a two-way
  // family-referral token (?ft=) — the vouch is already a fact
  // held server-side, so the form must not demand the referrer's
  // name or a typed code as the price of submitting. This flag
  // only ever suppresses those two requirements; every other
  // validation, and every non-referral arrival, is untouched.
  const hasReferralArrival = Boolean(resolvedReferrer) || Boolean(familyReferral)

  // Whether the code box applies is DERIVED, never latched
  // (verifier, 2026-12-10). hasCode is only the pink step's own
  // manual tick; choosing "I have a code" in step 3 (or arriving
  // on a resolved ?ref= link, which presets that source) shows
  // the box without setting it — so going back and choosing a
  // different source makes the box, its requirement, and any
  // code text simply not apply, instead of a stale tick blocking
  // the form or submitting a detached link's code. A ?ft= token
  // arrival never has a code box (its vouch travels server-side),
  // so it can no longer hide the Skip button behind a box nobody
  // can see.
  const showCode = !familyReferral && (referralSource === 'referral_code' || hasCode)

  // Give Care path (2026-12-06): a visitor who is here to PROVIDE
  // care gets giver-voiced versions of the three family-framed
  // spots — the services card question and helper, the timeline
  // question and helper, and the why-join placeholder. 'both'
  // keeps the family versions (they need care too). Only display
  // copy changes; every stored value is untouched.
  const isGiver = userType === 'caregiver'

  const generateReferralCode = (name: string) => {
    const cleanName = name.toUpperCase().slice(0, 4).padEnd(4, 'X')
    const random = Math.random().toString(36).substring(2, 6).toUpperCase()
    return `${cleanName}-${random}`
  }

  const getShareURL = () => {
    return `${window.location.origin}/waitlist?ref=${generatedReferralCode}`
  }

  const sanitize = (str: string) => {
    if (!str) return ''
    return str.replace(/[<>"'&]/g, '').trim()
  }

  const isValidEmail = (email: string) => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  }


  // Next/Back land at the top of the FORM, not the hero above it
  // (2026-12-10): scroll the card under the fixed header
  // (scroll-mt on the card), then focus the step heading without
  // letting focus scroll somewhere else. First render is left
  // alone so the page opens normally.
  useEffect(() => {
    if (firstStepRender.current) { firstStepRender.current = false; return }
    formCardRef.current?.scrollIntoView({ block: 'start' })
    stepRef.current?.focus({ preventScroll: true })
  }, [step])
  const nextStep = () => {
    let e = ''
    if (step === 1) {
      if (!sanitize(firstName)) e = 'Please enter your first name.'
      else if (!sanitize(lastName)) e = 'Please enter your last name.'
      else if (!isValidEmail(email.trim())) e = 'Please enter a valid email address.'
      else if (zipCode.trim().length !== 5) e = 'Please enter a valid 5-digit ZIP code.'
      else if (!userType) e = 'Please select what brings you here.'
    } else if (step === 2) {
      if (travelInterest && !/^\d{5}$/.test(travelZip.trim())) e = 'Please enter the 5-digit US ZIP code of where you would travel — or uncheck the travel box.'
      else if (!urgency) e = 'Please select your timeline.'
    } else if (step === 3) {
      if (!referralSource) e = 'Please tell us how you heard about Opeari.'
      else if (!hasReferralArrival && showReferralName && !referralName) e = 'Please tell us who referred you.'
      else if (referralSource === 'other' && !sourceDetail.trim()) e = 'Please tell us how you found us.'
    }
    if (e) { setError(e); return }
    // Gentle, non-blocking typo check: a likely gmail.co is shown
    // once, in place, with a one-tap fix. Tapping Next again keeps
    // exactly what was typed — it may be a real address.
    if (step === 1 && emailSuggestion(email) && typoSeenFor !== email.trim()) {
      setTypoSeenFor(email.trim())
      setTouched(prev => ({ ...prev, email: true }))
      document.getElementById('email')?.focus()
      return
    }
    setError(''); setStep(step + 1)
  }

  const handleSubmit = async (skipReferral = false) => {
    setError('')

    if (honeypot) return

    const cleanFirstName = sanitize(firstName)
    const cleanLastName = sanitize(lastName)
    const cleanEmail = email.trim().toLowerCase()
    const cleanZip = zipCode.trim()
    const cleanPhone = phoneDigitsToStore(phone) // US country code off, nothing truncated

    // Validation
    let validationError = ''
    if (!cleanFirstName) validationError = 'Please enter your first name.'
    else if (!cleanLastName) validationError = 'Please enter your last name.'
    else if (!cleanEmail || !isValidEmail(cleanEmail)) validationError = 'Please enter a valid email address.'
    else if (!cleanZip || cleanZip.length !== 5) validationError = 'Please enter a valid 5-digit ZIP code.'
    else if (travelInterest && !/^\d{5}$/.test(travelZip.trim())) validationError = 'Please enter the 5-digit US ZIP code of where you would travel — or uncheck the travel box.'
    else if (!urgency) validationError = 'Please select your timeline.'
    else if (!userType) validationError = 'Please select what brings you here.'
    else if (!referralSource) validationError = 'Please tell us how you heard about Opeari.'
    else if (!hasReferralArrival && showReferralName && !sanitize(referralName)) validationError = 'Please tell us who referred you.'
    else if (!hasReferralArrival && showCode && !skipReferral && !sanitize(enteredReferralCode)) validationError = referralSource === 'referral_code' ? 'Please enter your referral code — or go back and change how you heard about Opeari.' : 'Please enter your referral code — or untick that box.'
    else if (referralSource === 'other' && !sourceDetail.trim()) validationError = 'Please tell us how you found us.'

    if (validationError) {
      setError(validationError)
      // Focus handled by useEffect on error change
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }

    const refCode = generateReferralCode(cleanFirstName)
    setLoading(true)

    try {
      // Build #6: when the arrival link resolved to a referrer,
      // the referral on the row is that resolution — the display
      // name Breada's queue shows and the ids that put this row in
      // the referral lane — not the code text sitting in the form.
      // One referred_by column, up to two stated facts: the
      // friend named in step 3 and a code ticked in the pink
      // step. Both survive, labelled, for Breada's queue; a code
      // alone stays the bare code it has always been on this
      // column, and a resolved arrival still wins over both.
      // Skip drops the optional code, never the friend already
      // named in step 3.
      const statedName = showReferralName ? sanitize(referralName) : ''
      const statedCode = showCode && !skipReferral ? sanitize(enteredReferralCode) : ''
      const referredBy = familyReferral ? familyReferral.display
        : resolvedReferrer ? resolvedReferrer.display
        : statedName && statedCode ? `${statedName} (referral code: ${statedCode})`
        : statedName || statedCode || null
      const baseRow = {
        first_name: cleanFirstName,
        last_name: cleanLastName,
        email: cleanEmail,
        phone: cleanPhone || null, // Optional; + and extensions kept (waitlistInput)
        zip_code: cleanZip,
        role: userType,
        // Mapping urgency to 'looking_for' column (Text) per schema Plan A
        looking_for: urgency,
        // Mapping 'why_join' column explicitly
        why_join: whyJoin ? sanitize(whyJoin) : null,
        hear_about_us: referralSource,
        referred_by: referredBy,
        linkedin_url: linkedin ? sanitize(linkedin) : null,
        instagram_handle: instagram ? sanitize(instagram) : null, // New field
        referral_code: refCode,
      }
      const insertRow = {
        ...baseRow,
        // Build #9: the language choice rides the same
        // garnish-with-retry pattern as the Build #6 referral
        // columns — the row matters, the garnish never blocks it.
        // Fix pass: the travel fields ride it too.
        preferred_language: preferredLanguage,
        hear_about_us_detail: ['facebook', 'other'].includes(referralSource) ? (sanitize(sourceDetail) || null) : null,
        referrer_family_name: skipReferral || !hasVouch ? null : sanitize(referrerFamilyName) || null,
        referrer_family_email: skipReferral || !hasVouch ? null : referrerFamilyEmail.trim().toLowerCase() || null,
        // Connection step (2026-12-08): same garnish tier — the
        // row matters, these never block it, and a database
        // without migration 20261208040000 just retries without
        // them.
        connection_type: skipReferral ? null : recommendCaregiver ? 'referring_caretaker' : hasVouch && sanitize(referrerFamilyName) ? 'known_by_member' : null,
        connection_person_name: skipReferral || !hasVouch ? null : sanitize(referrerFamilyName) || null,
        // Iteration 2: the "I'm new here" box that set this is
        // gone, so the form no longer flags anyone. Skip always
        // meant null/false here; ticking nothing means the same.
        // Explicit semantics, not an accident: this lane is DEAD
        // from this form — no answer here sets it true, and
        // connection_type null is the only no-connection signal
        // a new row carries. Reviving a review lane is a
        // deliberate operator-side call on null.
        needs_personal_review: false,
        other_profile_url: otherProfile ? sanitize(otherProfile) : null,
        travel_interest: travelInterest,
        travel_zip: travelInterest ? travelZip.trim() : null,
        service_interests: serviceInterests,
        ...(resolvedReferrer && !familyReferral
          ? {
              referrer_member_id: resolvedReferrer.memberId,
              referrer_waitlist_id: resolvedReferrer.waitlistId,
              referrer_display: resolvedReferrer.display,
            }
          : {}),
        // Two-way referrals (2026-12-09): NO client-side garnish
        // for a token arrival — this client holds no referrer
        // fact to spread (D1). The vouch is stamped onto the row
        // server-side right after the insert (see below), so the
        // operator snapshot and the caregiver's id never pass
        // through the browser at all.
      }

      // Direct Supabase Insert. If the Build #6/#9/fix-pass columns
      // are not in the database yet, retry once without them — a
      // waitlist signup must never fail because the garnish is
      // missing; the row itself is the important part.
      let { error: dbError } = await supabase.from('waitlist').insert(insertRow)
      if (dbError) {
        // The retry is unconditional: insertRow always carries the
        // garnish keys (even an empty service_interests array), so
        // gating the retry on garnish state would let a missing
        // column fail a plain signup (verifier round 1, C4).
        const retry = await supabase.from('waitlist').insert(baseRow)
        dbError = retry.error
      }

      if (dbError) {
        if (dbError.code === '23505') { // Unique violation
          setError("You're already on the waitlist! When you're approved, your email will have everything you need to sign in.")
          window.scrollTo({ top: 0, behavior: 'smooth' })
          return
        }
        throw dbError
      }

      // Two-way referrals (2026-12-09): the row is in — now the
      // vouch is attached, server-side. The stamp RPC resolves
      // the arrival token inside the database and writes the
      // referrer's member id, the operator snapshot, and their
      // attribution choice onto the fresh row; this client never
      // holds any of those facts (D1). Best-effort like every
      // garnish: a failed stamp never fails the signup. It runs
      // BEFORE the confirmation email below, whose operator copy
      // reads the claimed row.
      if (familyToken && familyReferral) {
        try {
          await supabase.rpc('stamp_family_referral_attribution', { p_token: familyToken, p_email: cleanEmail })
        } catch {
          // The row stands; the vouch stamp is garnish.
        }
      }

      /* Fetch real waitlist count for "Queue Position" */
      // Use RPC function because RLS prevents anon from selecting rows to count them
      const { data: countData } = await supabase.rpc('get_waitlist_count')
      const realPosition = (countData || 0)

      // Success
      setGeneratedReferralCode(refCode)
      setQueuePosition(realPosition)
      setSuccess(true)
      window.scrollTo({ top: 0, behavior: 'smooth' })

      // Connection step, path (a) (2026-12-08): a caretaker
      // named at signup is referred through the SAME door as
      // the referral form — submit-referral stores the
      // pending_referrals record under its caps, emails the
      // caretaker her invitation, and sends the operator copy.
      // No parallel system, no second attach rule: the existing
      // triggers link her when she joins. Garnish like the
      // confirmation email below: a failure here changes
      // nothing about the signup. Sent only when the referral
      // can actually be stored — her name plus one reachable
      // contact, the function's own quick-door rule; anything
      // less and the signup simply carries the stated intent
      // (connection_type) for Breada's review.
      if (!skipReferral && recommendCaregiver) {
        const cleanCaretakerName = sanitize(caretakerName)
        const cleanCaretakerEmail = caretakerEmail.trim().toLowerCase()
        const cleanCaretakerPhone = phoneDigitsToStore(caretakerPhone)
        const caretakerContactOk =
          (cleanCaretakerEmail !== '' && isValidEmail(cleanCaretakerEmail)) ||
          cleanCaretakerPhone.split(' x')[0].replace(/\D/g, '').length >= 7
        if (cleanCaretakerName.length >= 2 && caretakerContactOk) {
          try {
            await fetch('/.netlify/functions/submit-referral', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                referrerName: `${cleanFirstName} ${cleanLastName}`,
                referrerEmail: cleanEmail,
                referrerPhone: cleanPhone,
                nannyName: cleanCaretakerName,
                nannyEmail: cleanCaretakerEmail,
                nannyPhone: cleanCaretakerPhone,
                attributionChoice: caretakerAttribution,
                shareConsent: caretakerAttribution !== 'private',
                nameDisplayConsent: caretakerAttribution === 'first_name_initial',
                notifyLanguage: preferredLanguage,
              })
            })
          } catch (referralErr) {
            console.warn('Caretaker referral submission failed (signup unaffected):', referralErr)
          }
        }
      }

      /**
       * PROCESS NOTE:
       * Users are inserted into Supabase with default status: 'pending'.
       * They DO NOT get immediate access or an account setup link.
       * The email below is purely a "We've saved your spot" confirmation.
       * Admin must manually review and approve in Supabase before sending an invite.
       */
      // Send confirmation email (Non-blocking)
      try {
        const response = await fetch('/.netlify/functions/send-waitlist-confirmation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            firstName: cleanFirstName,
            lastName: cleanLastName,
            zipCode: cleanZip,
            userType,
            referralSource,
            referralDetail: ['facebook', 'other'].includes(referralSource) ? sanitize(sourceDetail) : '',
            referralName: referredBy ?? '',
            referralCode: refCode,
            position: realPosition,
            childcareChallenge: whyJoin,
            language: preferredLanguage,
            travelInterest,
            travelZip: travelInterest ? travelZip.trim() : ''
          })
        })

        // Safely parse JSON only if response might contain it
        const contentType = response.headers.get('content-type')
        if (contentType && contentType.includes('application/json')) {
          const data = await response.json()
          if (data.ok && data.emailSent) {
            console.log('Confirmation email sent.', data.messageId)
            setEmailStatus({ sent: true, message: data.messageId })
          } else {
            console.warn('Email sending reported failure:', data.error)
            setEmailStatus({ sent: false, message: 'Could not send confirmation email.' })
          }
        } else {
          // Handle 404/500 text responses without throwing
          console.warn('Email endpoint returned non-JSON response:', response.status, response.statusText)
          setEmailStatus({ sent: false, message: 'Email service unavailable.' })
        }
      } catch (emailErr) {
        // Catch network errors (e.g. offline) or JSON parse errors
        console.error('Network/Logic error sending email:', emailErr)
        setEmailStatus({ sent: false, message: 'Network error sending email.' })
      }

    } catch (err: any) {
      console.error('Waitlist submission error:', err)
      const msg = (err.message && err.message.includes('row-level security'))
        ? 'Submission blocked by security policy. Please contact support.'
        : 'Something went wrong. Please try again or contact us.'

      setError(msg)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } finally {
      setLoading(false)
    }
  }

  const copyLink = () => {
    navigator.clipboard.writeText(getShareURL()).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  const shareNative = async () => {
    if (!navigator.share) { copyLink(); return }
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Join Opeari',
          text: 'Check out Opeari — neighborhood-powered childcare!',
          url: getShareURL()
        })
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          console.error('Share failed:', err)
        }
      }
    }
  }

  const launchConfetti = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    canvas.width = window.innerWidth
    canvas.height = window.innerHeight

    const colors = ['#1e6b4e', '#F8C3B3', '#3ca370', '#d8f5e5', '#5a8a72', '#fff']
    const confetti: any[] = []

    for (let i = 0; i < 200; i++) {
      confetti.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height - canvas.height,
        w: Math.random() * 10 + 4,
        h: Math.random() * 6 + 3,
        color: colors[Math.floor(Math.random() * colors.length)],
        speed: Math.random() * 2 + 1.5,
        angle: Math.random() * 360,
        spin: Math.random() * 0.15 - 0.075
      })
    }

    let frame = 0
    const maxFrames = 420

    // Respect reduced motion
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (prefersReducedMotion) return

    const animate = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      confetti.forEach(c => {
        c.y += c.speed
        c.x += Math.sin(c.angle) * 0.5
        c.angle += c.spin
        ctx.save()
        ctx.translate(c.x + c.w / 2, c.y + c.h / 2)
        ctx.rotate(c.angle)
        ctx.fillStyle = c.color
        ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h)
        ctx.restore()
      })
      frame++
      if (frame < maxFrames) {
        requestAnimationFrame(animate)
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
      }
    }
    animate()
  }

  useEffect(() => {
    if (success) {
      // Small delay to ensure canvas is mounted
      setTimeout(() => launchConfetti(), 100)
    }
  }, [success])

  // Focus error summary when error appears
  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.focus()
    }
  }, [error])

  // Build #6: resolve the referral code once, on arrival. A code
  // that resolves prefills the referral fields with itself (so the
  // form shows exactly what will be submitted); a code that
  // resolves to nobody attaches nothing.
  useEffect(() => {
    if (!referredByCode) return
    let active = true
    ;(async () => {
      const { data } = await supabase.rpc('resolve_referral_code', { p_code: referredByCode })
      const row = Array.isArray(data) ? data[0] : null
      if (!active || !row) return
      setResolvedReferrer({
        kind: row.kind,
        memberId: row.member_id ?? null,
        waitlistId: row.waitlist_id ?? null,
        display: row.display,
      })
      setReferralSource('referral_code')
      setEnteredReferralCode(referredByCode)
    })()
    return () => { active = false }
  }, [referredByCode])

  // Two-way referrals (2026-12-09): resolve the family-referral
  // token once, on arrival. A live token means this signup
  // carries a caregiver's vouch: after the row inserts, the
  // stamp RPC attaches the vouch server-side (their member id,
  // the operator snapshot, their attribution choice). All this
  // client ever learns is the display their choice permits. A
  // dead token attaches nothing and the signup proceeds exactly
  // as an unreferred one.
  useEffect(() => {
    if (!familyToken) return
    let active = true
    ;(async () => {
      const { data } = await supabase.rpc('resolve_family_referral_link', { p_token: familyToken })
      const r = (data || {}) as { valid?: boolean; display?: string | null; attribution_choice?: string | null }
      if (!active || !r.valid) return
      setFamilyReferral({
        display: r.display ?? null,
        choice: r.attribution_choice ?? null,
      })
      // Human-lens fix (2026-12-09): the token IS this arrival's
      // referral source. Preset the hear-about select to the
      // referral lane so the form never asks this visitor for a
      // referrer's name or a typed code — the vouch already
      // travels server-side with the token (the stamp below),
      // and a private or anonymous referrer cannot be named by
      // the visitor anyway.
      setReferralSource('referral_code')
    })()
    return () => { active = false }
  }, [familyToken])


  // Shared input styles
  const inputClass = "w-full px-[14px] py-2.5 border border-[#546E5C] rounded-[10px] font-[Comfortaa] text-base min-w-0 text-[#1e6b4e] bg-white transition-all focus:outline-none focus:border-[#1e6b4e] focus:ring-4 focus:ring-[#1e6b4e]/10 placeholder:text-[#658585]"
  const labelClass = "block text-[0.7rem] font-bold mb-1.5 text-[#527a6a] uppercase tracking-wide"
  const es = preferredLanguage === 'es'
  // One-tap typo fix, offered never imposed (see waitlistInput).
  const typoHint = (value: string, apply: (v: string) => void) => {
    const fixed = emailSuggestion(value)
    if (!fixed) return null
    return (
      <p className="mt-1.5 text-[0.8rem] text-[#527a6a] ml-1 leading-tight">
        {es ? '¿Quisiste decir ' : 'Did you mean '}
        <button type="button" onClick={() => apply(fixed)} className="font-bold text-[#1e6b4e] underline break-all">{fixed}</button>
        {es ? '? Toca para corregirlo, o sigue si el tuyo está bien.' : '? Tap to fix it, or carry on if yours is right.'}
      </p>
    )
  }

  // 200% text at 320px (third verifier, 2026-12-10): overflow-x
  // clip on html/body meant anything past the edge was not merely
  // scrolled away, it was unreachable — the opened pink step's
  // "Anonymous" radio ended at x=360, Spanish step 4 at x=412,
  // Next at x=365 (Siguiente 465), and the hero's "neighborhood."
  // at x=456, which is exactly the body scrollWidth the earlier
  // caveat could not explain (a word spilling out of a block whose
  // own box fits). Two causes, two rules below: a long word breaks
  // rather than spills ([overflow-wrap:anywhere], inherited, and
  // unlike break-word it also lowers min-content, so flex labels
  // can actually shrink), and horizontal chrome is in px while
  // text stays in rem — rem padding doubled with the text, so
  // container+card+pink+indent ate 160 of 320px before a word
  // started. The px values are the designed ones, so normal-size
  // rendering is unchanged; only large text stops paying twice.
  // The pink step's indent goes further and gives itself back as
  // text grows (28px normally, 0 at 200%), so "Anonymous" fits
  // whole instead of breaking off its last letter.
  return (
    <div className="min-h-screen bg-[#fffaf5] font-[Comfortaa] text-[#1e6b4e] flex flex-col [overflow-wrap:anywhere]">
      <Helmet>
        <title>Opeari - Join the Waitlist</title>
        <meta name="description" content="Join the waitlist for Opeari — a private network for coordinating care with the sitters and families you already trust. Every request is reviewed personally." />

        {/* Open Graph */}
        <meta property="og:title" content="Opeari - Join the Waitlist" />
        <meta property="og:description" content="Join the waitlist for Opeari — a private network for coordinating care with the sitters and families you already trust. Every request is reviewed personally." />
        <meta property="og:image" content="https://opeari.com/opeari-waitlist.png" />
        <meta property="og:url" content="https://opeari.com/waitlist" />

        {/* Twitter */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Opeari - Join the Waitlist" />
        <meta name="twitter:description" content="Join the waitlist for Opeari — a private network for coordinating care with the sitters and families you already trust. Every request is reviewed personally." />
        <meta name="twitter:image" content="https://opeari.com/opeari-waitlist.png" />
      </Helmet>
      <style>{`
        @keyframes float-pear {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-8px); }
        }
        .animate-float-pear {
          animation: float-pear 6s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .animate-float-pear { animation: none; }
        }
      `}</style>


      {/* Main Content Area */}
      <div className="flex-1 w-full max-w-[1200px] mx-auto px-[32px] py-6 grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-16 items-start max-lg:grid-cols-[minmax(0,1fr)] max-lg:gap-5 max-md:px-[16px] max-md:py-3">
        {/* Hero Column */}
        <div className="text-center sticky top-[6.5rem] max-lg:static min-w-0">
          <h1 className="text-[2.5rem] leading-tight mb-4 text-[#1e6b4e] max-md:text-[1.7rem] max-md:mb-2 font-extrabold">
            Welcome to the neighborhood.
          </h1>
          <p className="text-base leading-relaxed text-[#527a6a] mb-6 max-w-[420px] mx-auto max-md:text-[0.95rem] max-md:mb-2">
            Opeari is invite-only. Join the waitlist below — we review every request personally, and members join through someone who knows them. Have an invite link from a member? It tells us who sent you; every account still opens with our review.
          </p>
          {!success && <img src={heroImg} alt="Opeari Village" className="w-[180px] mx-auto mb-4 max-lg:w-[84px] max-lg:my-1" onError={(e) => (e.currentTarget.style.display = 'none')} />}


          {/* Trust Badges */}
          <div className="flex flex-wrap justify-center gap-2 gap-x-4 max-lg:hidden border-t border-[#8BD7C7] pt-4 max-w-[420px] mx-auto">
            {[
              { icon: <polyline points="20 6 9 17 4 12" />, text: 'Childcare coordination, made easy' },
              { icon: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>, text: 'Private, trusted connections' },
              { icon: <><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>, text: 'Flexible schedules that fit your life' }
            ].map((item, i) => (
              <div key={i} className="flex items-center gap-2 font-semibold text-[0.85rem] p-1.5 px-2.5 rounded-lg transition-all hover:text-[#154a36] hover:font-bold group">
                <div className="w-7 h-7 bg-[#e8f5f0] rounded-full flex items-center justify-center flex-shrink-0 transition-all group-hover:scale-110 group-hover:shadow-[0_0_16px_rgba(30,107,78,0.2)]">
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 stroke-[#1e6b4e] fill-none stroke-[2.5]" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {item.icon}
                  </svg>
                </div>
                {item.text}
              </div>
            ))}
          </div>

          {/* Pears Decoration (Moved from Right Card) */}
        </div>

        {/* Form Card */}
        <div ref={formCardRef} className="bg-white p-[24px] rounded-3xl shadow-[0_10px_32px_rgba(30,107,78,0.14)] border border-[#8BD7C7] max-md:p-[20px] max-md:rounded-[24px] min-w-0 scroll-mt-24">
          {error && (
            <div
              ref={errorRef}
              role="alert"
              tabIndex={-1}
              className="bg-[#FDECEA] text-[#B3261E] p-3 rounded-lg text-sm mb-4 text-center border border-[#B3261E]/30 focus:outline-none focus:ring-2 focus:ring-[#B3261E]/40 focus:ring-offset-2"
            >
              {error}
            </div>
          )}

          {referredByCode && !success && (
            <div className="inline-flex max-w-full items-center gap-[8px] bg-[#F8C3B3]/30 border border-[#F8C3B3] rounded-full px-[16px] py-2 text-[0.85rem] text-[#1e6b4e] mb-6 font-bold">
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0 stroke-current fill-none" strokeWidth="2">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
              </svg>
              {resolvedReferrer
                ? `Referred by ${resolvedReferrer.display} — referred requests sit at the top of the review list`
                : 'Invited by a neighbor'}
            </div>
          )}

          {familyToken && !success && (
            <div className="inline-flex max-w-full items-center gap-[8px] bg-[#F8C3B3]/30 border border-[#F8C3B3] rounded-full px-[16px] py-2 text-[0.85rem] text-[#1e6b4e] mb-6 font-bold">
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0 stroke-current fill-none" strokeWidth="2">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
              </svg>
              {familyReferral
                ? familyReferral.display
                  ? `Referred by ${familyReferral.display} — referred requests sit at the top of the review list`
                  : familyReferral.choice === 'anonymous'
                    ? 'Referred by a local caregiver — referred requests sit at the top of the review list'
                    : 'Referred by someone who knows your family — referred requests sit at the top of the review list'
                : 'Invited by a neighbor'}
            </div>
          )}

          {!success ? (
            <div>
              {/* Honeypot */}
              <input
                type="text"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
                className="absolute -left-[9999px]"
                tabIndex={-1}
                autoComplete="off"
              />


              <div className="mb-6">
                <div className="flex flex-wrap gap-x-[12px] justify-between text-[0.75rem] font-bold text-[#527a6a] mb-2"><span>{preferredLanguage === 'es' ? `Paso ${step} de 4` : `Step ${step} of 4`}</span><span>{[preferredLanguage === 'es' ? 'Lo básico' : 'The basics', preferredLanguage === 'es' ? 'Cuidado' : 'Care', preferredLanguage === 'es' ? 'Un poco más' : 'A little more', preferredLanguage === 'es' ? 'Tu comunidad' : 'Your village'][step - 1]}</span></div>
                <div className="h-2 rounded-full bg-[#e8f5f0]" role="progressbar" aria-valuenow={step} aria-valuemin={1} aria-valuemax={4} aria-label={preferredLanguage === 'es' ? 'Progreso' : 'Progress'}><div className="h-2 rounded-full bg-[#1e6b4e] transition-all" style={{ width: `${step * 25}%` }} /></div>
                <h2 ref={stepRef} tabIndex={-1} className="sr-only">{preferredLanguage === 'es' ? `Paso ${step} de 4` : `Step ${step} of 4`}</h2>
              </div>
              {step === 1 && <>
              {/* Name Row */}
              <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
                <div className="mb-4">
                  <label htmlFor="firstName" className={labelClass}>First Name <span className="text-[#B3261E]" aria-hidden="true">*</span></label>
                  <input
                    id="firstName"
                    type="text"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    maxLength={50}
                    autoComplete="given-name"
                    className={inputClass}
                    aria-required="true"
                    onBlur={() => setTouched(prev => ({ ...prev, first: true }))}
                    aria-invalid={!firstName && touched.first ? 'true' : 'false'}
                    aria-describedby={!firstName && touched.first ? 'firstName-error' : undefined}
                  />
                  {touched.first && !firstName && (
                    <p id="firstName-error" role="alert" className="mt-1 text-xs text-[#B3261E] ml-1">Please enter your first name.</p>
                  )}
                </div>
                <div className="mb-4">
                  <label htmlFor="lastName" className={labelClass}>Last Name <span className="text-[#B3261E]" aria-hidden="true">*</span></label>
                  <input
                    id="lastName"
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    maxLength={50}
                    autoComplete="family-name"
                    className={inputClass}
                    aria-required="true"
                    onBlur={() => setTouched(prev => ({ ...prev, last: true }))}
                    aria-invalid={!lastName && touched.last ? 'true' : 'false'}
                    aria-describedby={!lastName && touched.last ? 'lastName-error' : undefined}
                  />
                  {touched.last && !lastName && (
                    <p id="lastName-error" role="alert" className="mt-1 text-xs text-[#B3261E] ml-1">Please enter your last name.</p>
                  )}
                </div>
              </div>

              {/* Email Row */}
              <div className="mb-4">
                <label htmlFor="email" className={labelClass}>Email Address <span className="text-[#B3261E]" aria-hidden="true">*</span></label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@email.com"
                  autoComplete="email"
                  className={`${inputClass} ${touched.email && !isValidEmail(email) ? 'border-[#B3261E] focus:border-[#B3261E]' : ''}`}
                  onBlur={() => setTouched(prev => ({ ...prev, email: true }))}
                  aria-required="true"
                  aria-invalid={touched.email && !isValidEmail(email) ? 'true' : 'false'}
                  aria-describedby={touched.email && !isValidEmail(email) ? "email-error" : undefined}
                />
                {touched.email && email && !isValidEmail(email) && (
                  <p id="email-error" className="mt-1 text-xs text-[#B3261E] ml-1" role="alert">Please enter a valid email address.</p>
                )}
                {touched.email && typoHint(email, setEmail)}
              </div>

              {/* Phone / ZIP Row */}
              <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1 mb-4">
                <div>
                  <label htmlFor="phone" className={labelClass}>Phone Number</label>
                  <input
                    id="phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(formatUsPhone(e.target.value))}
                    placeholder="(555) 555-5555"
                    autoComplete="tel"
                    className={inputClass}
                  />
                  <p className="text-[0.7rem] text-[#527a6a] mt-1.5 ml-1 opacity-80 leading-tight">
                    Optional — only used if we need to reach you about your spot.
                  </p>
                </div>
                <div>
                  <label htmlFor="zipCode" className={labelClass}>Zip Code <span className="text-[#B3261E]" aria-hidden="true">*</span></label>
                  <input
                    id="zipCode"
                    type="text"
                    value={zipCode}
                    onChange={(e) => setZipCode(e.target.value.replace(/\D/g, '').slice(0, 5))}
                    maxLength={5}
                    inputMode="numeric"
                    autoComplete="postal-code"
                    className={`${inputClass} ${touched.zip && zipCode.length > 0 && zipCode.length < 5 ? 'border-[#B3261E] focus:border-[#B3261E]' : ''}`}
                    onBlur={() => setTouched(prev => ({ ...prev, zip: true }))}
                    aria-required="true"
                    aria-invalid={touched.zip && zipCode.length > 0 && zipCode.length < 5 ? 'true' : 'false'}
                    aria-describedby={touched.zip && zipCode.length > 0 && zipCode.length < 5 ? "zip-error" : undefined}
                  />
                  {touched.zip && zipCode && zipCode.length < 5 && (
                    <p id="zip-error" className="mt-1 text-xs text-[#B3261E] ml-1" role="alert">Zip code must be 5 digits.</p>
                  )}
                </div>
              </div>

              {/* Role Selection */}
              <div className="mb-4">
                <label id="role-label" className={labelClass}>What brings you here? <span className="text-[#B3261E]" aria-hidden="true">*</span></label>
                <div role="radiogroup" aria-labelledby="role-label" className="grid grid-cols-3 gap-[12px] mb-4 max-sm:gap-[8px] [&>*]:min-w-0">
                  {[
                    { value: 'family', label: 'Find Care', sub: 'Need childcare help', selectedClass: 'border-[#1e6b4e] border-2 bg-[#e8f5f0] shadow-[0_2px_8px_rgba(30,107,78,0.15)]', icon: <><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></> },
                    { value: 'caregiver', label: 'Give Care', sub: 'Looking to provide care', selectedClass: 'border-[#8BD7C7] border-2 bg-[#8BD7C7]/20 shadow-[0_2px_8px_rgba(139,215,199,0.45)]', icon: <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" /> },
                    { value: 'both', label: 'Both', sub: 'Need care & want to give', selectedClass: 'border-[#F8C3B3] border-2 bg-[#F8C3B3]/25 shadow-[0_2px_8px_rgba(248,195,179,0.55)]', icon: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></> }
                  ].map((role) => (
                    <label key={role.value} className="cursor-pointer relative">
                      <input
                        type="radio"
                        name="role"
                        value={role.value}
                        checked={userType === role.value}
                        onChange={() => setUserType(role.value)}
                        className="sr-only peer"
                      />
                      <div className={`border rounded-xl p-[12px] px-[4px] text-center transition-all h-full flex flex-col items-center justify-center min-h-[110px]
                        peer-focus-visible:ring-4 peer-focus-visible:ring-[#1e6b4e] peer-focus-visible:ring-offset-2
                        ${userType === role.value
                          ? role.selectedClass
                          : 'border-[#8BD7C7] bg-white'}`}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true" className={`w-[24px] h-[24px] mb-1.5 stroke-[1.5] fill-none ${userType === role.value ? 'stroke-[#1e6b4e]' : 'stroke-[#527a6a]'}`} strokeLinecap="round" strokeLinejoin="round">
                          {role.icon}
                        </svg>
                        <span className={`text-[0.8rem] font-bold leading-tight ${userType === role.value ? 'text-[#1e6b4e]' : 'text-[#527a6a]'}`}>
                          {role.label}
                        </span>
                        <span className={`text-[0.65rem] mt-1 leading-tight ${userType === role.value ? 'text-[#1e6b4e]' : 'text-[#8faaaa]'}`}>
                          {role.sub}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* Preferred language (Build #9): asked bilingually, in
                  the form itself, because the approval + welcome flow
                  happens before this person has an account or a
                  Settings page. Stored on the waitlist row; approval
                  copies it onto the member record. */}
              <div className="mb-4">
                <label id="language-label" className={labelClass}>Preferred language / Idioma preferido</label>
                <div role="radiogroup" aria-labelledby="language-label" className="flex gap-[12px]">
                  {[
                    { value: 'en', label: 'English' },
                    { value: 'es', label: 'Español' },
                  ].map((option) => (
                    <label key={option.value} className="cursor-pointer flex-1 min-w-0">
                      <input
                        type="radio"
                        name="preferredLanguage"
                        value={option.value}
                        checked={preferredLanguage === option.value}
                        onChange={() => { setPreferredLanguage(option.value); setLangHint(option.value as 'en' | 'es') }}
                        className="sr-only peer"
                      />
                      <div className={`border rounded-xl p-[12px] text-center transition-all
                        peer-focus-visible:ring-4 peer-focus-visible:ring-[#1e6b4e] peer-focus-visible:ring-offset-2
                        ${preferredLanguage === option.value
                          ? 'border-[#1e6b4e] border-2 bg-[#e8f5f0] shadow-[0_2px_8px_rgba(30,107,78,0.15)]'
                          : 'border-[#8BD7C7] bg-white'}`}
                      >
                        <span className={`text-[0.85rem] font-bold ${preferredLanguage === option.value ? 'text-[#1e6b4e]' : 'text-[#527a6a]'}`}>
                          {option.label}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              </>}
              {step === 2 && <>
              {/* Service interests (2026-12-05; moved above Travel
                  and copy corrected 2026-12-06): doula, overnight
                  newborn and live-in nanny care are live kinds —
                  matched personally during early launch; pet care
                  is still a hand-raise. The section header follows
                  the language picked above (the language question
                  itself stays bilingual). */}
              <div className="mb-4">
                <label id="services-label" className={labelClass}>{preferredLanguage === 'es' ? '¿Para qué más?' : 'Other Services'}</label>
                <div className="border border-[#8BD7C7] rounded-xl p-[12px] bg-white">
                  <span className="block text-[0.85rem] font-bold text-[#1e6b4e] mb-1">
                    {isGiver
                      ? (preferredLanguage === 'es' ? '¿Qué otro cuidado ofreces?' : 'What other care do you offer?')
                      : (preferredLanguage === 'es' ? '¿Para qué más usarías Opeari?' : 'What else would you use Opeari for?')}
                  </span>
                  <span className="block text-[0.7rem] text-[#527a6a] mb-3 leading-tight opacity-80">
                    {isGiver
                      ? (preferredLanguage === 'es'
                        ? 'Opcional. Además del cuidado de niños ocasional y regular: el cuidado de doula, el cuidado nocturno del recién nacido y el cuidado de niños viviendo en casa ya están disponibles; durante nuestro lanzamiento inicial, coordinamos esas conexiones personalmente. El cuidado de mascotas todavía no se puede reservar; marcarlo solo levanta la mano.'
                        : "Optional. Beyond babysitting and nanny care: doula care, overnight newborn care, and live-in nanny care are live kinds — during our early launch, we make those matches personally. Pet care isn't bookable yet; checking it just raises your hand.")
                      : (preferredLanguage === 'es'
                        ? 'Opcional. El cuidado de doula, el cuidado nocturno del recién nacido y el cuidado de niños viviendo en casa ya están disponibles; durante nuestro lanzamiento inicial, coordinamos esas solicitudes personalmente. El cuidado de mascotas todavía no se ofrece; marcarlo solo levanta la mano.'
                        : "Optional. Doula care, overnight newborn care, and live-in nanny care are available now — during our early launch, we match those requests personally. Pet care isn't offered yet; checking it just raises your hand.")}
                  </span>
                  <div className="space-y-2" role="group" aria-labelledby="services-label">
                    {SERVICE_INTEREST_OPTIONS.map((option) => (
                      <label key={option.value} className="flex items-center gap-[12px] cursor-pointer" style={{ display: 'flex' }}>
                        <input
                          type="checkbox"
                          checked={serviceInterests.includes(option.value)}
                          onChange={() => toggleServiceInterest(option.value)}
                          className="w-4 h-4 accent-[#1e6b4e]"
                          style={{ width: 16, height: 16, flexShrink: 0 }}
                        />
                        <span className="text-[0.85rem] font-bold text-[#1e6b4e]">
                          {preferredLanguage === 'es' ? option.es : option.en}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {/* Travel interest (fix pass): optional gauge for
                  expansion. We're growing city by city and
                  prioritizing the places members want to go — the
                  ZIP is the demand signal Breada reads in her
                  queue. US ZIPs only. The section header follows
                  the language picked above (2026-12-06); only the
                  language question itself stays bilingual. */}
              <div className="mb-4">
                <label id="travel-label" className={labelClass}>{preferredLanguage === 'es' ? '¿Viajas?' : 'Travel'}</label>
                {/* Inline layout styles: the legacy global CSS
                    (label{display:block}, input{width:100%}) is
                    unlayered and beats Tailwind's layered utilities
                    for exactly these two properties. */}
                <label className="flex items-start gap-[12px] cursor-pointer border border-[#8BD7C7] rounded-xl p-[12px] bg-white" style={{ display: 'flex' }}>
                  <input
                    type="checkbox"
                    checked={travelInterest}
                    onChange={(e) => setTravelInterest(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#1e6b4e]"
                    style={{ width: 16, height: 16, flexShrink: 0 }}
                    aria-labelledby="travel-label"
                  />
                  <span>
                    <span className="block text-[0.85rem] font-bold text-[#1e6b4e]">
                      {preferredLanguage === 'es' ? 'Usaría Opeari cuando viajo' : "I'd use Opeari when traveling"}
                    </span>
                    <span className="block text-[0.7rem] text-[#527a6a] mt-1 leading-tight opacity-80">
                      {preferredLanguage === 'es'
                        ? 'Estamos creciendo ciudad por ciudad y priorizando los lugares a los que nuestros miembros quieren ir. Cuéntanos a dónde, y trabajaremos para crear allí una comunidad de familias y cuidadoras recomendadas: personas que llegan a través de alguien que las conoce.'
                        : "We're growing city by city and prioritizing the places our members want to go. Tell us where, and we'll work to grow a village of referred families and caregivers there — people who join through someone who knows them."}
                    </span>
                  </span>
                </label>
                {travelInterest && (
                  <div className="mt-3">
                    <label htmlFor="travelZip" className={labelClass}>
                      {preferredLanguage === 'es' ? '¿A dónde? (código postal de EE. UU.)' : 'Where to? (US ZIP code)'}
                    </label>
                    <input
                      id="travelZip"
                      type="text"
                      inputMode="numeric"
                      autoComplete="postal-code"
                      maxLength={5}
                      value={travelZip}
                      onChange={(e) => setTravelZip(e.target.value.replace(/\D/g, '').slice(0, 5))}
                      placeholder="90266"
                      className={inputClass}
                      aria-invalid={travelZip.length > 0 && !/^\d{5}$/.test(travelZip)}
                    />
                    {travelZip.length > 0 && !/^\d{5}$/.test(travelZip) && (
                      <p className="text-[0.7rem] text-[#B3261E] mt-1.5 ml-1 leading-tight">
                        {preferredLanguage === 'es' ? 'Ingresa un código postal de 5 dígitos.' : 'Please enter a 5-digit US ZIP code.'}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Timeline & Referral Source - STACKED */}
              <div className="flex flex-col gap-4">
                <div className="mb-2">
                  <label htmlFor="urgency" className={labelClass}>Timeline <span className="text-[#B3261E]" aria-hidden="true">*</span></label>
                  <select
                    id="urgency"
                    value={urgency}
                    onChange={(e) => setUrgency(e.target.value)}
                    className={`${inputClass} appearance-none cursor-pointer bg-[url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%231e6b4e' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")] bg-no-repeat bg-[right_14px_center] pr-10`}
                    aria-required="true"
                  >
                    <option value="">{isGiver ? (preferredLanguage === 'es' ? '¿Cuándo podrías empezar?' : 'When could you start?') : 'When do you need care?'}</option>
                    <option value="asap">ASAP (Ready now)</option>
                    <option value="1-3months">1-3 months</option>
                    <option value="3-6months">3-6 months</option>
                    <option value="exploring">Just exploring</option>
                  </select>
                  <p className="text-[0.7rem] text-[#527a6a] mt-1.5 ml-1 opacity-80 leading-tight">
                    {isGiver
                      ? (preferredLanguage === 'es' ? 'Nos ayuda a saber a partir de cuándo puedes empezar a ofrecer cuidado.' : 'Helps us know when you could start with a family.')
                      : 'Helps us prioritize families who need care immediately.'}
                  </p>
                </div>

              </div>

              </>}
              {step === 3 && <>
              <div className="flex flex-col gap-4">
                {/* Source */}
                <div className="mb-2">
                  <label htmlFor="referralSource" className={labelClass}>How did you hear? <span className="text-[#B3261E]" aria-hidden="true">*</span></label>
                  <select
                    id="referralSource"
                    value={referralSource}
                    onChange={(e) => {
                      setReferralSource(e.target.value)
                      if (e.target.value !== 'referral_code') setReferralName('')
                      if (!['facebook', 'other'].includes(e.target.value)) setSourceDetail('')
                      // Build #6: choosing a different source than
                      // the link's detaches the link's referral.
                      if (resolvedReferrer && e.target.value !== 'referral_code') setResolvedReferrer(null)
                    }}
                    className={`${inputClass} appearance-none cursor-pointer bg-[url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%231e6b4e' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")] bg-no-repeat bg-[right_14px_center] pr-10`}
                    aria-required="true"
                  >
                    <option value="">Select...</option>
                    <option value="friend">A friend told me</option>
                    <option value="neighbor">Neighbor</option>
                    <option value="referral_code" className="font-bold">I have a code/name</option>
                    <option value="parent_group">Parent group</option>
                    <option value="tiktok">TikTok</option>
                    <option value="instagram">Instagram</option>
                    <option value="facebook">Facebook</option>
                    <option value="search">Google search</option>
                    <option value="other">Other</option>
                  </select>
                  <p className="text-[0.7rem] text-[#527a6a] mt-1.5 ml-1 opacity-80 leading-tight">
                    {preferredLanguage === 'es'
                      ? 'Nos ayuda a saber dónde nos están encontrando los vecinos, para estar en los lugares correctos.'
                      : 'It helps us know where neighbors are finding Opeari, so we can show up in the right places.'}
                  </p>
                </div>

                {/* Source detail (2026-12-08): the specific
                    channels are answers on the question above now,
                    so this free text only rides the two branches
                    where one more fact matters — Facebook (which
                    group? prompted, optional: the recruiting map)
                    and Other (how did you find us? required, as
                    its predecessor field was). Stored in
                    hear_about_us_detail; cleared whenever the
                    source changes away from these branches. */}
                {referralSource === 'facebook' && (
                  <div className="mb-2 animate-in slide-in-from-top-2 duration-200">
                    <label htmlFor="sourceDetail" className={labelClass}>{preferredLanguage === 'es' ? '¿Qué grupo?' : 'Which group?'}</label>
                    <input
                      id="sourceDetail"
                      type="text"
                      value={sourceDetail}
                      onChange={(e) => setSourceDetail(e.target.value)}
                      placeholder={preferredLanguage === 'es' ? 'Nombre del grupo' : 'Group name'}
                      maxLength={100}
                      className={inputClass}
                    />
                    <p className="text-[0.7rem] text-[#527a6a] mt-1.5 ml-1 opacity-80 leading-tight">
                      {preferredLanguage === 'es'
                        ? 'Si nos viste en un grupo, dinos cuál — así sabemos dónde presentarnos.'
                        : 'If you saw us in a group, tell us which one — it helps us know where to introduce ourselves.'}
                    </p>
                  </div>
                )}

                {referralSource === 'other' && (
                  <div className="mb-2 animate-in slide-in-from-top-2 duration-200">
                    <label htmlFor="sourceDetail" className={labelClass}>
                      {preferredLanguage === 'es' ? '¿Cómo nos encontraste?' : 'How did you find us?'} <span className="text-[#B3261E]" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="sourceDetail"
                      type="text"
                      value={sourceDetail}
                      onChange={(e) => setSourceDetail(e.target.value)}
                      placeholder={preferredLanguage === 'es' ? 'Cuéntanos' : 'Tell us'}
                      maxLength={100}
                      className={inputClass}
                      aria-required="true"
                    />
                  </div>
                )}

                {(showReferralName && referralSource !== 'referral_code' && !hasReferralArrival) && (
                  <div className="mb-4">
                    <label htmlFor="referralName" className={labelClass}>
                      Who referred you? <span className="text-[#B3261E]" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="referralName"
                      type="text"
                      value={referralName}
                      onChange={(e) => setReferralName(e.target.value)}
                      placeholder="Their name"
                      maxLength={100}
                      className={inputClass}
                      aria-required="true"
                    />
                  </div>
                )}
              </div>

              <div className="mb-4">
                <label htmlFor="linkedin" className={labelClass}>
                  LinkedIn <span className="text-[#8faaaa] font-normal normal-case tracking-normal">(Optional — helps us get to know you)</span>
                </label>
                <input
                  id="linkedin"
                  type="url"
                  value={linkedin}
                  onChange={(e) => setLinkedin(e.target.value)}
                  placeholder="linkedin.com/in/you"
                  className={inputClass}
                />
              </div>

              <div className="mb-4">
                <button
                  type="button"
                  onClick={() => setInstagram(prev => prev === '' ? '@' : '')}
                  className="text-sm font-semibold text-[#1e6b4e] flex items-center gap-2 hover:opacity-80 mb-2"
                  aria-expanded={instagram !== ''}
                >
                  <span className={`transition-transform duration-200 ${instagram ? 'rotate-90' : ''}`} aria-hidden="true"></span>
                  Have an Instagram handle?
                </button>

                {instagram !== '' && (
                  <div className="mt-2 animate-in slide-in-from-top-2 duration-200">
                    <label htmlFor="instagram" className={labelClass}>Instagram Handle</label>
                    <input
                      id="instagram"
                      type="text"
                      value={instagram === '@' ? '' : instagram}
                      onChange={(e) => setInstagram(e.target.value)}
                      placeholder="@yourusername"
                      className={inputClass}
                    />
                  </div>
                )}
              </div>

              {/* Another profile or website (2026-12-08): one
                  flexible URL for whatever the person actually
                  uses — their own site, a profile on another
                  platform. LinkedIn and Instagram above stay
                  as they are; this catches everything else. */}
              <div className="mb-4">
                <label htmlFor="otherProfile" className={labelClass}>
                  {preferredLanguage === 'es' ? 'Otro perfil o sitio web' : 'Another profile or website'} <span className="text-[#8faaaa] font-normal normal-case tracking-normal">(Optional)</span>
                </label>
                <input
                  id="otherProfile"
                  type="url"
                  value={otherProfile}
                  onChange={(e) => setOtherProfile(e.target.value)}
                  placeholder={preferredLanguage === 'es' ? 'tusitio.com' : 'yoursite.com'}
                  className={inputClass}
                />
              </div>

              <div className="mb-4">
                <label htmlFor="whyJoin" className={labelClass}>Why join?</label>
                <textarea
                  id="whyJoin"
                  value={whyJoin}
                  onChange={(e) => setWhyJoin(e.target.value)}
                  placeholder={isGiver ? (preferredLanguage === 'es' ? 'Cinco años de experiencia cuidando niños, buscando una familia cercana entre semana...' : 'Nanny of 5 years, looking for a weekday family nearby...') : 'Looking for a date-night sitter nearby...'}
                  className={`${inputClass} min-h-[60px] resize-y`}
                />
                <p className="text-[0.7rem] text-[#527a6a] mt-1.5 ml-1 opacity-80 leading-tight">
                  Optional — helps us learn about your situation.
                </p>
              </div>

              </>}
              {step === 4 && <>
              <div className="rounded-3xl border-2 border-[#F8C3B3] bg-[#F8C3B3]/35 p-[16px] mb-4">
              {/* Connection step (2026-12-08): "Who's in your
                  village?" — asked once, right after the basics,
                  because Opeari is a village: everyone arrives
                  some way. One question, three honest answers,
                  all optional — leaving every option unselected
                  skips it, and skipping is never an error. The
                  paths are deliberately different under the hood
                  (migration 20261208040000): (a) creates a real
                  caretaker referral through submit-referral at
                  submit time, with the referral form's own
                  attribution choice; (b) stores a stated
                  connection only — the "why we ask" line says
                  nobody is contacted; (c) flags the row for
                  personal review, and says so warmly, because
                  that flag is a routing lane, not a penalty.
                  The vouch block further down the form is a
                  separate mechanism (a person Opeari may
                  contact; the caregiver kickoff) — two fields,
                  two meanings, one control each. */}
              {true && (
                <div className="mb-4">
                  <p className="text-[0.85rem] font-bold text-[#1e6b4e] mb-1 leading-snug">
                    {preferredLanguage === 'es' ? 'Empecemos a crear tu comunidad.' : "Let's start building your village."}
                  </p>
                  <p className="text-[0.8rem] text-[#527a6a] mb-3 ml-1 leading-tight">
                    <strong className="text-[#1e6b4e] font-extrabold">{es ? 'Opeari funciona por recomendaciones.' : 'Opeari is referral-based.'}</strong>{' '}
                    {es
                      ? 'Las buenas peras conocen a buenas peras. Marca lo que aplique, o sáltatelo por ahora.'
                      : 'Good pears know good pears. Tick whatever applies — or skip it for now.'}
                  </p>
                  {isGiver && <p className="text-[0.8rem] text-[#1e6b4e] mb-3 ml-1 leading-snug">{es ? 'Puedes unirte a la lista de espera hoy. Para que te consideremos para nuestra comunidad fundadora, necesitarás la recomendación de una familia.' : 'You can join the waitlist today. To be considered for our founding community, you will need a referral from a family you have cared for.'}</p>}
                  <div role="group" aria-label={preferredLanguage === 'es' ? 'Empecemos a crear tu comunidad.' : "Let's start building your village."} className="flex flex-col gap-2">
                    {/* Path (a): refer a caretaker */}
                    <div>
                      <label className="flex items-start gap-[12px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={recommendCaregiver}
                          onChange={(e) => setRecommendCaregiver(e.target.checked)}
                          className="mt-1 w-4 h-4 shrink-0 accent-[#1e6b4e]"
                          style={{ width: 16, height: 16, flexShrink: 0 }}
                        />
                        <span className="text-[0.85rem] font-bold text-[#1e6b4e]">
                          {preferredLanguage === 'es' ? 'Tengo una persona cuidadora que me encantaría recomendar' : "I have a caregiver I'd love to recommend"}
                        </span>
                      </label>
                      {recommendCaregiver && (
                        <div className="mt-2 ml-[clamp(0px,calc(56px_-_1.75rem),28px)] animate-in slide-in-from-top-2 duration-200">
                          <label htmlFor="caretakerName" className={labelClass}>
                            {preferredLanguage === 'es' ? 'Su nombre' : 'Their name'}
                          </label>
                          <input
                            id="caretakerName"
                            type="text"
                            value={caretakerName}
                            onChange={(e) => setCaretakerName(e.target.value)}
                            placeholder={preferredLanguage === 'es' ? 'Su nombre completo' : 'Their full name'}
                            maxLength={100}
                            className={`${inputClass} mb-2`}
                          />
                          <div className="grid grid-cols-2 gap-[12px] max-md:grid-cols-1">
                            <div>
                              <label htmlFor="caretakerEmail" className={labelClass}>
                                {preferredLanguage === 'es' ? 'Su correo electrónico' : 'Their email'}
                              </label>
                              <input
                                id="caretakerEmail"
                                type="email"
                                value={caretakerEmail}
                                onChange={(e) => setCaretakerEmail(e.target.value)}
                                placeholder="them@email.com"
                                maxLength={200}
                                className={inputClass}
                              />
                              {caretakerEmail.includes('@') && typoHint(caretakerEmail, setCaretakerEmail)}
                            </div>
                            <div>
                              <label htmlFor="caretakerPhone" className={labelClass}>
                                {preferredLanguage === 'es' ? 'Su teléfono' : 'Their phone'}
                              </label>
                              <input
                                id="caretakerPhone"
                                type="tel"
                                value={caretakerPhone}
                                onChange={(e) => setCaretakerPhone(formatUsPhone(e.target.value))}
                                placeholder="(555) 555-5555"
                                className={inputClass}
                              />
                            </div>
                          </div>
                          <p className="text-[0.7rem] text-[#527a6a] mt-2 ml-1 opacity-80 leading-tight">
                            {preferredLanguage === 'es'
                              ? 'Le enviaremos una invitación para unirse a la lista de espera y solo le escribiremos sobre esta recomendación. Con su correo o su teléfono basta.'
                              : "We'll invite them to join the waitlist, and we'll only contact them about this referral. Their email or their phone is enough."}
                          </p>
                          {caretakerName.trim().length >= 2 &&
                            !(isValidEmail(caretakerEmail.trim()) || caretakerPhone.replace(/\D/g, '').length >= 7) && (
                            <p className="text-[0.7rem] text-[#B3261E] mt-1.5 ml-1 leading-tight">
                              {preferredLanguage === 'es'
                                ? 'Añade su correo o su teléfono para que podamos invitarle, o déjalo así y pregúntale tú directamente más adelante.'
                                : 'Add their email or phone so we can invite them — or leave it as is and ask them yourself later.'}
                            </p>
                          )}
                          <p className="text-[0.8rem] font-bold text-[#1e6b4e] mt-3 mb-2">
                            {preferredLanguage === 'es' ? '¿Cómo debemos acreditar tu recomendación?' : 'How should we credit your referral?'}
                          </p>
                          <div role="radiogroup" aria-label={preferredLanguage === 'es' ? '¿Cómo debemos acreditar tu recomendación?' : 'How should we credit your referral?'} className="flex flex-col gap-2">
                            {([
                              { value: 'first_name_initial', en: 'First name + last initial (e.g. Erin C.)', es: 'Nombre + inicial del apellido (p. ej., Erin C.)' },
                              { value: 'anonymous', en: 'Anonymous — "someone nearby"', es: 'Anónimo: «alguien de la zona»' },
                              { value: 'private', en: 'Keep my referral private — do not show it on their profile', es: 'Mantener mi recomendación en privado: no mostrarla en su perfil' },
                            ] as const).map((option) => (
                              <label key={option.value} className="flex items-start gap-[12px] cursor-pointer">
                                <input
                                  type="radio"
                                  name="caretakerAttribution"
                                  value={option.value}
                                  checked={caretakerAttribution === option.value}
                                  onChange={() => setCaretakerAttribution(option.value)}
                                  className="mt-0.5 w-4 h-4 shrink-0 accent-[#1e6b4e]"
                                  style={{ width: 16, height: 16, flexShrink: 0 }}
                                />
                                <span className="text-[0.8rem] text-[#1e6b4e]">
                                  {preferredLanguage === 'es' ? option.es : option.en}
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>                  </div>
                </div>
              )}

              {/* Referral block (2026-12-07 kickoff; restyled +
                  widened 2026-12-08): Opeari is referral-based, so
                  this block sits in a warm tinted panel of its
                  own — a referral is part of how members get
                  accepted, the warm door, not a hurdle — and
                  every role gets a version of it. The caregiver
                  names a family who can refer her and the
                  original kickoff applies (the waitlist trigger
                  + send-caregiver-referral-kickoff email her a
                  short referral request; the microcopy says so,
                  per the form-transparency rule). A family or
                  both signup names someone who can vouch for
                  them; that is stored for Breada's review and
                  nobody is emailed — the trigger and the
                  function both gate on role = 'caregiver' — and
                  the family microcopy promises only that. Both
                  fields are optional on every path; the email
                  is used for this referral and nothing else. */}
              <div className="mb-3">
                <label className="flex items-start gap-[12px] cursor-pointer">
                  <input type="checkbox" checked={hasVouch} onChange={(e) => setHasVouch(e.target.checked)} className="mt-1 w-4 h-4 shrink-0 accent-[#1e6b4e]" style={{ width: 16, height: 16, flexShrink: 0 }} />
                  <span className="text-[0.85rem] font-bold text-[#1e6b4e]">{es ? 'Alguien me presentó Opeari o puede recomendarme' : 'Someone introduced me, or can vouch for me'}</span>
                </label>
              {hasVouch && (
                <div className="mt-2 ml-[clamp(0px,calc(56px_-_1.75rem),28px)] rounded-2xl border border-[#e8a58f] bg-white/70 p-[16px]">
                  <label htmlFor="referrerFamilyName" className={labelClass}>
                    {isGiver
                      ? (preferredLanguage === 'es' ? 'Una familia que puede recomendarte' : 'A family who can refer you')
                      : (preferredLanguage === 'es' ? 'Alguien que puede recomendarte' : 'Someone who can vouch for you')} <span className="text-[#8faaaa] font-normal normal-case tracking-normal">(Optional)</span>
                  </label>
                  <input
                    id="referrerFamilyName"
                    type="text"
                    value={referrerFamilyName}
                    onChange={(e) => setReferrerFamilyName(e.target.value)}
                    placeholder={preferredLanguage === 'es' ? 'Su nombre' : 'Their name'}
                    maxLength={100}
                    className={`${inputClass} mb-2`}
                  />
                  <input
                    id="referrerFamilyEmail"
                    type="email"
                    value={referrerFamilyEmail}
                    onChange={(e) => setReferrerFamilyEmail(e.target.value)}
                    placeholder={preferredLanguage === 'es' ? 'Su correo electrónico' : 'Their email'}
                    maxLength={200}
                    className={inputClass}
                    aria-label={isGiver
                      ? (preferredLanguage === 'es' ? 'Correo electrónico de la familia' : "Referring family's email")
                      : (preferredLanguage === 'es' ? 'Correo electrónico de la persona que puede recomendarte' : 'Email of the person who can vouch for you')}
                  />
                  {referrerFamilyEmail.includes('@') && typoHint(referrerFamilyEmail, setReferrerFamilyEmail)}
                  <p className="text-[0.7rem] text-[#527a6a] mt-1.5 ml-1 opacity-80 leading-tight">
                    {isGiver
                      ? (preferredLanguage === 'es'
                        ? 'Si una familia a la que has cuidado puede dar fe de tu trabajo, le enviaremos un correo breve pidiéndole tu recomendación en tu nombre. Solo le escribiremos sobre esta recomendación. Es opcional: también puedes pedírselo directamente más adelante.'
                        : "If a family you've cared for can vouch for you, we'll email them a short referral request on your behalf. We'll only email them about this referral. Optional — you can also ask them yourself later.")
                      : (preferredLanguage === 'es'
                        ? 'Si una familia o una persona cuidadora que te conoce puede recomendarte, escribe su nombre aquí: una recomendación cuenta por completo cuando revisamos tu solicitud, y podríamos contactar a esa persona para saber más. Es opcional: también puedes pedírselo directamente más adelante.'
                        : 'If a family or a caregiver who knows you can vouch for you, name them here — a referral counts in full when we review your request, and we may reach out to them to hear more. Optional — you can also ask them yourself later.')}
                  </p>
                </div>
              )}
              </div>
              {/* A family-referral token already carries its vouch
                  server-side, so that arrival gets no code box to
                  fill in. A code chosen in step 3 (or preset by a
                  resolved link) stays ticked — going back changes
                  that answer; editing the code away from a link
                  still detaches it (Build #6). */}
              {!familyReferral && (
                <div className="mb-2">
                  <label className="flex items-start gap-[12px] cursor-pointer">
                    <input type="checkbox" checked={showCode} disabled={referralSource === 'referral_code'} onChange={(e) => setHasCode(e.target.checked)} className="mt-1 w-4 h-4 shrink-0 accent-[#1e6b4e]" style={{ width: 16, height: 16, flexShrink: 0 }} />
                    <span className="text-[0.85rem] font-bold text-[#1e6b4e]">{es ? 'Tengo un código de recomendación' : 'I have a referral code'}</span>
                  </label>
                  {showCode && (
                    <div className="mt-2 ml-[clamp(0px,calc(56px_-_1.75rem),28px)]">
                      <label htmlFor="enteredReferralCode" className={labelClass}>{es ? 'Código de recomendación' : 'Referral Code'}</label>
                      <input id="enteredReferralCode" type="text" value={enteredReferralCode} onChange={(e) => { setEnteredReferralCode(e.target.value); if (resolvedReferrer && e.target.value !== referredByCode) setResolvedReferrer(null) }} placeholder={es ? 'Tu código' : 'Enter referral code'} className={inputClass} />
                      {referralSource === 'referral_code' && !hasReferralArrival && <p className="text-[0.7rem] text-[#527a6a] mt-1.5 ml-1 leading-tight">{es ? 'Elegiste que tienes un código, así que lo necesitamos aquí. Puedes volver atrás para cambiar tu respuesta.' : 'You said you have a code, so we need it here. You can go back to change that answer.'}</p>}
                    </div>
                  )}
                </div>
              )}

              </div>
              <p className="text-center mt-5 mb-3 text-[0.8rem] text-[#527a6a]">
                By joining, you agree to our{' '}
                <a href="/terms" className="font-bold text-[#1e6b4e] underline">Terms</a>
                {' '}and{' '}
                <a href="/privacy" className="font-bold text-[#1e6b4e] underline">Privacy Policy</a>.
              </p>

              {!recommendCaregiver && !hasVouch && !showCode && (
                <button type="button" onClick={() => handleSubmit(true)} disabled={loading} className="w-full py-3.5 mb-3 bg-white border-2 border-[#1e6b4e] text-[#1e6b4e] rounded-full font-bold text-base disabled:opacity-70">
                  {preferredLanguage === 'es' ? 'Saltar por ahora y unirme' : 'Skip for now and join'}
                </button>
              )}
              <button
                type="button"
                onClick={() => handleSubmit()}
                disabled={loading}
                className="w-full py-4 bg-[#1e6b4e] text-white rounded-full font-bold text-lg transition-all shadow-[0_4px_12px_rgba(30,107,78,0.2)] hover:bg-[#154a36] hover:-translate-y-0.5 hover:shadow-[0_6px_16px_rgba(30,107,78,0.3)] disabled:opacity-70 disabled:cursor-not-allowed disabled:transform-none relative"
              >
                {loading ? (
                  <span className="inline-block w-5 h-5 border-[3px] border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  preferredLanguage === 'es' ? 'Únete a la lista de espera' : 'Join the waitlist'
                )}
              </button>

              {/* Batch 3: one of exactly two "free during beta"
                  placements (the other is the approval welcome
                  email). Quiet, by the join button, no price and
                  no model named — and never repeated in the
                  booking flow. */}
              <p className="text-center mt-3 text-[0.8rem] text-[#527a6a]">
                {preferredLanguage === 'es' ? 'Gratis mientras estamos en beta.' : "Free while we're in beta."}
              </p>

              <p className="text-center mt-4 text-[0.8rem] text-[#527a6a] opacity-80">
                We respect your privacy. No spam, just updates.
              </p>
              </>}

              <div className="flex flex-wrap gap-[12px] mt-6">
                {step > 1 && <button type="button" onClick={() => { setError(''); setStep(step - 1) }} className="px-[24px] py-3.5 rounded-full border-2 border-[#1e6b4e] font-bold text-[#1e6b4e] bg-white">{preferredLanguage === 'es' ? 'Atrás' : 'Back'}</button>}
                {step < 4 && <button type="button" onClick={nextStep} className="grow px-[16px] py-3.5 rounded-full bg-[#1e6b4e] text-white font-bold text-lg shadow-[0_4px_12px_rgba(30,107,78,0.2)]">{preferredLanguage === 'es' ? 'Siguiente' : 'Next'}</button>}
              </div>
            </div>
          ) : (
            /* Success State */
            <div className="text-center py-2 relative z-10 min-w-0 [overflow-wrap:anywhere]">


              <canvas ref={canvasRef} className="fixed inset-0 w-full h-full pointer-events-none z-[999]" />
              <img src={heroImg} alt="Opeari Village" className="w-[180px] mx-auto mb-2 max-w-full h-auto" />
              <h2 className="text-[#1e6b4e] text-[2rem] mb-2 font-bold relative z-10">You're on the list!</h2>
              <p className="text-[#527a6a] mb-5 relative z-10">Thanks, <span className="font-bold">{firstName}</span>. Your request is in — here&rsquo;s what happens next.
                {emailStatus?.sent === false && (
                  <span className="block text-sm text-[#F8C3B3] mt-2 bg-[#1e6b4e] px-[12px] py-1 rounded-full font-bold">
                    Note: Confirmation email failed to send, but you are signed up.
                  </span>
                )}
              </p>

              {/* What happens next (Build #2): the same three steps
                  the confirmation email and the pending screen state —
                  personal review, approval email with a temporary
                  password, change it in Settings. */}
              <div className="bg-[#f8fdf9] rounded-2xl py-5 px-[20px] mb-6 text-left border border-[#c8e6d9] relative z-10">
                <ol className="space-y-3 text-[0.95rem] text-[#527a6a] leading-relaxed list-none">
                  <li><span className="font-bold text-[#1e6b4e]">1.</span> We review every request personally.</li>
                  <li><span className="font-bold text-[#1e6b4e]">2.</span> When you&rsquo;re approved, an email arrives with a temporary password and a sign-in link.</li>
                  <li><span className="font-bold text-[#1e6b4e]">3.</span> Sign in, change your password in Settings — and you&rsquo;re in.</li>
                </ol>
                {resolvedReferrer && (
                  <p className="mt-3 text-[0.9rem] text-[#527a6a]">
                    {resolvedReferrer.display} is attached as your referrer — referred requests sit at the top of the review list.
                  </p>
                )}
                {familyReferral && (
                  <p className="mt-3 text-[0.9rem] text-[#527a6a]">
                    {familyReferral.display
                      ? `${familyReferral.display} is attached as your referrer — referred requests sit at the top of the review list.`
                      : 'Your referral is attached to your request — referred requests sit at the top of the review list.'}
                  </p>
                )}
              </div>

              <div className="bg-[#d8f5e5] rounded-2xl py-4 px-[32px] mx-auto inline-block max-w-full min-w-[min(200px,100%)] mb-6 shadow-inner relative z-10">
                <div className="text-[3.5rem] font-bold text-[#1e6b4e] leading-none mb-1">#{queuePosition}</div>
                <div className="text-[0.9rem] text-[#527a6a] uppercase tracking-widest font-bold">in line</div>
              </div>

              <div className="bg-gradient-to-br from-[#f8fdf9] to-white py-6 px-[24px] rounded-2xl text-left border border-[#c8e6d9] shadow-[0_4px_16px_rgba(30,107,78,0.06)] relative z-10">
                <h4 className="text-[#1e6b4e] mb-1.5 font-bold text-lg">{es ? '¿Conoces a alguien a quien también le encantaría Opeari?' : 'Know someone who would also love Opeari?'}</h4>
                <p className="text-[0.9rem] text-[#527a6a] mb-5">
                  Opeari grows through people who know each other. Share your link — it tells us who sent them, and every member here arrives through someone who knows them.
                </p>

                {/* Clean Code Display. Horizontal chrome is px, not
                    rem, and the button may wrap: at 200% root text the
                    old rem padding + whitespace-nowrap clipped
                    "Copy Link" past 320/360px (verifier, 2026-12-10). */}
                <div className="bg-[#fffaf5] border border-[#c8e6d9] rounded-xl py-4 px-[16px] mb-4 flex flex-wrap items-center justify-between gap-[16px]">
                  <div className="min-w-0 max-w-full">
                    <div className="text-[0.7rem] text-[#527a6a] uppercase tracking-wide font-bold mb-1">Your Referral Code</div>
                    <div className="text-2xl font-bold text-[#1e6b4e] tracking-wider font-mono">{generatedReferralCode}</div>
                  </div>
                  <button
                    onClick={copyLink}
                    className={`px-[20px] py-2.5 rounded-lg font-bold transition-all whitespace-normal max-w-full min-w-0 text-center shadow-sm ${copied ? 'bg-[#F8C3B3] text-[#1e6b4e]' : 'bg-[#1e6b4e] text-white hover:bg-[#154a36] hover:-translate-y-0.5'}`}
                  >
                    {copied ? 'Copied Link!' : 'Copy Link'}
                  </button>
                </div>

                {/* After signup only, and only through the person's
                    own device: native share sheet, or copy. Opeari
                    never emails a third party from here. */}
                <button onClick={shareNative} className="w-full flex flex-wrap items-center justify-center gap-[6px] py-3 px-[12px] mt-3 border border-[#c8e6d9] rounded-lg bg-white font-semibold text-[0.85rem] text-[#1e6b4e] transition-all hover:border-[#1e6b4e] hover:bg-[#d8f5e5]">
                  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] stroke-current fill-none stroke-2" aria-hidden="true"><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><line x1="8.59" y1="13.51" x2="15.42" y2="17.49" /><line x1="15.41" y1="6.51" x2="8.59" y2="10.49" /></svg>
                  {es ? 'Compartir' : 'Share'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}