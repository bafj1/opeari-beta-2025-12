import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { Eye, EyeOff } from 'lucide-react'
import { Helmet } from 'react-helmet-async'
import { strings, useLangHint } from '../lib/i18n'
import LogoLink from '../components/common/LogoLink'

// Port (2026-12-01, Breada's call): password is the DEFAULT sign-in
// this page offers. The emailed sign-in link was removed in Wave 1
// while the vendor's emailed-link defect (SU-574355) was unrepaired —
// a visible door that cannot open only strands people. It returned
// 2026-12-03, after a fresh emailed link was proven to verify
// end-to-end: members can also ask for a one-time sign-in link by
// email. The link never creates an account (shouldCreateUser off) —
// entry stays waitlist + approval only.

export default function Login() {
  const navigate = useNavigate()
  const { user } = useAuth()
  // Build #9: sign-in renders in the reader's chosen language — the
  // toggle sets the device hint the pending screen and (after
  // approval) the member preference build on.
  const [lang, setLang] = useLangHint()
  const S = strings(lang).login
  const SS = strings(lang).settings
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetEmail, setResetEmail] = useState('')
  const [resetState, setResetState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkEmail, setLinkEmail] = useState('')
  const [linkState, setLinkState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')

  // Redirect if already logged in (inside effect to prevent render loop)
  useEffect(() => {
    if (user) {
      navigate('/dashboard')
    }
  }, [user, navigate])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      if (error) throw error

      // Check intent and routing
      const metadata = data.user?.user_metadata || {}
      const intent = metadata.intent
      // Normalize onboarding_complete (handle boolean or string "true")
      const rawOnboarding = metadata.onboarding_complete
      const onboardingComplete = rawOnboarding === true || rawOnboarding === 'true' || !!metadata.onboarding_skipped_at

      console.log('Login Redirect Logic:', {
        rawIntent: intent,
        onboardingComplete,
        userId: data.user.id
      })

      if (!intent) {
        console.log('Redirecting: Missing intent -> /onboarding?step=0')
        navigate('/onboarding?step=0')
      } else if (!onboardingComplete) {
        console.log('Redirecting: Incomplete -> /onboarding?step=0')
        navigate('/onboarding?step=0')
      } else {
        console.log('Redirecting: Complete -> checking role')
        if (intent === 'caregiver') {
          console.log('Redirecting: Caregiver -> /village')
          navigate('/village')
        } else {
          console.log('Redirecting: Family/Other -> /village')
          navigate('/village')
        }
      }
    } catch (err: any) {
      console.error('Login error:', err)
      if (err.message?.includes('Invalid login')) {
        setError(S.invalidError)
      } else if (err.message?.includes('Email not confirmed')) {
        setError(S.notConfirmedError)
      } else {
        setError(S.genericError)
      }
    } finally {
      setLoading(false)
    }
  }

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    setResetState('sending')

    try {
      // Support reset (2026-12-01): emailed reset links are broken
      // vendor-side (SU-574355), so a forgot-password request lands
      // in password_reset_requests and Opeari support emails a
      // temporary password through its own pipe. The confirmation
      // below is identical whether or not the email belongs to an
      // account — nothing here may reveal which addresses have one.
      const { error } = await supabase
        .from('password_reset_requests')
        .insert({ email: resetEmail.trim().toLowerCase() })

      if (error) throw error

      setResetState('sent')
    } catch (err) {
      console.error('Reset request error:', err)
      setResetState('error')
    }
  }

  const handleLinkRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    setLinkState('sending')

    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: linkEmail.trim().toLowerCase(),
        options: {
          // An emailed sign-in link must never create an account:
          // entry stays waitlist + approval only.
          shouldCreateUser: false,
          // Land on the same confirm page every other auth email
          // link uses; it exchanges the token and routes onward.
          emailRedirectTo: `${window.location.origin}/auth/confirm`,
        },
      })

      if (error) {
        // With shouldCreateUser off, an address with no account comes
        // back as otp_disabled ("Signups not allowed for otp"). That
        // outcome gets the same neutral confirmation as a real send —
        // nothing here may reveal which addresses have an account.
        const code = (error as { code?: string }).code
        if (code === 'otp_disabled' || error.message?.includes('Signups not allowed')) {
          setLinkState('sent')
          return
        }
        throw error
      }

      setLinkState('sent')
    } catch (err) {
      console.error('Sign-in link error:', err)
      setLinkState('error')
    }
  }

  return (
    <div className="min-h-screen bg-[#fffaf5] flex">
      <Helmet>
        <title>Opeari - Login</title>
        <meta name="description" content="Sign in to Opeari to coordinate care with sitters you already know and trust." />

        {/* Open Graph */}
        <meta property="og:title" content="Opeari - Login" />
        <meta property="og:description" content="Sign in to Opeari to coordinate care with sitters you already know and trust." />
        <meta property="og:image" content="https://opeari.com/opeari-village-hero.png" />
        <meta property="og:url" content="https://opeari.com/login" />

        {/* Twitter */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Opeari - Login" />
        <meta name="twitter:description" content="Sign in to Opeari to coordinate care with sitters you already know and trust." />
        <meta name="twitter:image" content="https://opeari.com/opeari-village-hero.png" />
      </Helmet>
      {/* Left Panel - Branding */}
      <div className="hidden lg:flex lg:w-[45%] bg-gradient-to-br from-[#1E6B4E] to-[#2d7a5e] p-12 pt-12 flex-col text-white relative overflow-hidden gap-12">
        {/* Decorative circles */}
        <div className="absolute top-20 right-20 w-32 h-32 bg-white/5 rounded-full" />
        <div className="absolute bottom-40 left-10 w-24 h-24 bg-white/5 rounded-full" />

        <div className="relative z-10">
          {/* Logo with spacing */}
          <Link to="/" className="flex items-center gap-2 mb-12 hover:opacity-90 transition-opacity">
            <img
              src="/icon.svg"
              alt="Opeari"
              className="w-8 h-8 block"
              style={{ filter: 'brightness(0) invert(1)' }}
            />
            <span className="text-xl font-bold text-white">Opeari</span>
          </Link>

          <h2
            className="text-3xl font-bold mb-4"
            style={{ color: '#F9E3D2', opacity: 1 }}
          >
            {S.welcomeBack}
          </h2>
          <p className="relative z-20 text-white text-opacity-90 text-lg mb-10">
            {S.tagline}
          </p>

          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-2 h-2 bg-white/60 rounded-full" />
              <span className="text-white/90">{S.bulletConfirm}</span>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-2 h-2 bg-white/60 rounded-full" />
              <span className="text-white/90">{S.bulletFollow}</span>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-2 h-2 bg-white/60 rounded-full" />
              <span className="text-white/90">{S.bulletSummary}</span>
            </div>
          </div>
        </div>

        {/* Mascot */}
        <img
          src="/opeari-welcome-green.webp"
          alt="Opeari mascot"
          className="w-40 h-40 object-contain self-center opacity-90"
        />
      </div>

      {/* Right Panel - Form (and Nav) */}
      <div className="flex-1 flex flex-col items-center justify-center relative bg-[#fffaf5]">
        {/* Simplified Nav inside Right Panel */}
        <nav className="absolute top-0 right-0 w-full flex justify-end items-center gap-8 p-6 pr-8 overflow-visible z-10">
          {/* Logo home link — the branding panel that carries it is
              desktop-only, so on phone this nav is the way home.
              Hidden on lg, where the left panel already shows it. */}
          <LogoLink className="lg:hidden mr-auto" />
          {/* hidden on phone, exactly as in the shared Header's guest
              nav — with the logo restored there is no room for all
              three links at phone width */}
          <Link to="/why-opeari" className="hidden md:block text-sm text-[#1e6b4e] hover:underline">Why Opeari</Link>
          <Link to="/faq" className="hidden md:block text-sm text-[#1e6b4e] hover:underline">FAQ</Link>
          <Link
            to="/waitlist"
            className="px-5 py-2 bg-[#F8C3B3] text-[#1e6b4e] rounded-full text-sm font-semibold hover:bg-[#f5b2a1] transition-colors whitespace-nowrap"
          >
            {S.joinWaitlist}
          </Link>
        </nav>

        {/* lg:max-w-lg: the desktop lg:p-12 left a 286px card interior,
            so "Remember me" and "Forgot your password?" touched
            (2.7px apart, Dec 11). Wider only where there is room. */}
        <div className="w-full max-w-md lg:max-w-lg p-6 lg:p-12 mt-16 lg:mt-0">
          <div className="bg-white rounded-[24px] shadow-[0_10px_32px_rgba(30,107,78,0.14)] border border-[#8BD7C7] p-8">
            {/* Language toggle (Build #9) */}
            <div className="flex justify-end gap-2 mb-4" role="group" aria-label="Language / Idioma">
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-4 py-1.5 rounded-full text-xs font-bold border-2 border-[#8BD7C7] transition-colors ${lang === 'en' ? 'bg-[#1E6B4E] text-white' : 'bg-white text-[#1E6B4E]'}`}
              >
                {SS.english}
              </button>
              <button
                type="button"
                onClick={() => setLang('es')}
                className={`px-4 py-1.5 rounded-full text-xs font-bold border-2 border-[#8BD7C7] transition-colors ${lang === 'es' ? 'bg-[#1E6B4E] text-white' : 'bg-white text-[#1E6B4E]'}`}
              >
                {SS.espanol}
              </button>
            </div>
            {/* Header */}
            <div className="mb-8">
              <h1 className="text-2xl font-bold text-[#1E6B4E] mb-2">{S.signIn}</h1>
              <p className="text-[#5a6e5a]">{S.signInSub}</p>
            </div>

            {/* Error Message */}
            {error && (
              <div className="bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded-xl mb-6 text-sm">
                {error}
              </div>
            )}

            {/* Form */}
            <form onSubmit={handleLogin} className="space-y-5">
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-[#1E6B4E] mb-2">
                  {S.email}
                </label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  autoComplete="email"
                  className="w-full px-4 py-3 rounded-xl border border-[#546E5C] text-[#1E6B4E] placeholder-[#546E5C] focus:outline-none focus:border-[#1E6B4E] focus:ring-2 focus:ring-[#1E6B4E]/20 transition-all"
                />
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-medium text-[#1E6B4E] mb-2">
                  {S.password}
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={S.passwordPlaceholder}
                    required
                    autoComplete="current-password"
                    className="w-full px-4 py-3 pr-12 rounded-xl border border-[#546E5C] text-[#1E6B4E] placeholder-[#546E5C] focus:outline-none focus:border-[#1E6B4E] focus:ring-2 focus:ring-[#1E6B4E]/20 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-[#5a6e5a] hover:text-[#1E6B4E] transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>

              {/* Wrap as whole controls, never mid-phrase: at phone width
                  the two cannot share a line, so the forgot link drops
                  below instead of both breaking in half with no gap. */}
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
                {/* Custom Checkbox */}
                <label className="flex items-center gap-3 cursor-pointer select-none shrink-0 mb-0">
                  <div className="relative">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="sr-only peer"
                      aria-label={S.rememberMe}
                    />
                    <div
                      className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-all
                        ${rememberMe
                          ? 'bg-[#1e6b4e] border-[#1e6b4e]'
                          : 'bg-white border-[#8bd7c7]'
                        }
                        peer-focus:ring-2 peer-focus:ring-[#1e6b4e]/20 peer-focus:ring-offset-1`}
                    >
                      {rememberMe && (
                        <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </div>
                  </div>
                  <span className="text-sm text-[#2F3E34] whitespace-nowrap">{S.rememberMe}</span>
                </label>

                <button
                  type="button"
                  onClick={() => {
                    setResetOpen((open) => !open)
                    if (!resetEmail && email) setResetEmail(email)
                  }}
                  aria-expanded={resetOpen}
                  className="text-[#1E6B4E] font-medium hover:underline whitespace-nowrap shrink-0"
                >
                  {S.forgot}
                </button>
              </div>

              <div className="space-y-3">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-12 bg-[#1E6B4E] text-white font-semibold rounded-full hover:bg-[#165a40] transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_6px_16px_rgba(30,107,78,0.28)]"
                >
                  {loading ? S.signingIn : S.signIn}
                </button>

              </div>
            </form>

            {/* Emailed sign-in link (returned 2026-12-03) — a second
                door beside the password, never a replacement. The
                confirmation is identical whether or not the address
                has an account, same as the reset panel below. */}
            <div className="flex items-center gap-4 mt-6" aria-hidden="true">
              <div className="flex-1 border-t border-[#8bd7c7]" />
              <span className="text-sm text-[#546E5C]">{S.linkOr}</span>
              <div className="flex-1 border-t border-[#8bd7c7]" />
            </div>

            <button
              type="button"
              onClick={() => {
                setLinkOpen((open) => !open)
                if (!linkEmail && email) setLinkEmail(email)
              }}
              aria-expanded={linkOpen}
              className="w-full h-12 mt-4 bg-white text-[#1E6B4E] font-semibold rounded-full border-2 border-[#1E6B4E] hover:bg-[#1E6B4E]/5 transition-colors"
            >
              {S.linkToggle}
            </button>

            {linkOpen && (
              <div className="mt-6 rounded-xl border border-[#8bd7c7] bg-[#fffaf5] px-5 py-5">
                {linkState === 'sent' ? (
                  <div className="text-center">
                    <p className="font-semibold text-[#1E6B4E] mb-2">{S.linkSentTitle}</p>
                    <p className="text-sm text-[#5a6e5a]">
                      {S.linkSentBody}
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleLinkRequest} className="space-y-4">
                    <div>
                      <p className="font-semibold text-[#1E6B4E] mb-1">{S.linkTitle}</p>
                      <p className="text-sm text-[#5a6e5a]">
                        {S.linkBody}
                      </p>
                    </div>
                    {linkState === 'error' && (
                      <div className="bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded-xl text-sm" role="alert">
                        {S.linkError}
                      </div>
                    )}
                    <div>
                      <label htmlFor="link-email" className="block text-sm font-medium text-[#1E6B4E] mb-2">
                        {S.email}
                      </label>
                      <input
                        id="link-email"
                        type="email"
                        value={linkEmail}
                        onChange={(e) => setLinkEmail(e.target.value)}
                        placeholder="you@example.com"
                        required
                        autoComplete="email"
                        className="w-full px-4 py-3 rounded-xl border border-[#546E5C] text-[#1E6B4E] placeholder-[#546E5C] focus:outline-none focus:border-[#1E6B4E] focus:ring-2 focus:ring-[#1E6B4E]/20 transition-all"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={linkState === 'sending'}
                      className="w-full py-3 bg-[#1E6B4E] text-white font-semibold rounded-full hover:bg-[#165a40] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {linkState === 'sending' ? S.linkSending : S.linkButton}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Support password reset — emailed reset links are broken
                vendor-side, so requests are collected here and Opeari
                support emails a temporary password (the
                password_reset_requests table + the reset runbook). */}
            {resetOpen && (
              <div className="mt-6 rounded-xl border border-[#8bd7c7] bg-[#fffaf5] px-5 py-5">
                {resetState === 'sent' ? (
                  <div className="text-center">
                    <p className="font-semibold text-[#1E6B4E] mb-2">{S.resetSentTitle}</p>
                    <p className="text-sm text-[#5a6e5a]">
                      {S.resetSentBody}
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleResetRequest} className="space-y-4">
                    <div>
                      <p className="font-semibold text-[#1E6B4E] mb-1">{S.resetTitle}</p>
                      <p className="text-sm text-[#5a6e5a]">
                        {S.resetBody}
                      </p>
                    </div>
                    {resetState === 'error' && (
                      <div className="bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded-xl text-sm" role="alert">
                        {S.resetError}
                      </div>
                    )}
                    <div>
                      <label htmlFor="reset-email" className="block text-sm font-medium text-[#1E6B4E] mb-2">
                        {S.email}
                      </label>
                      <input
                        id="reset-email"
                        type="email"
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        placeholder="you@example.com"
                        required
                        autoComplete="email"
                        className="w-full px-4 py-3 rounded-xl border border-[#546E5C] text-[#1E6B4E] placeholder-[#546E5C] focus:outline-none focus:border-[#1E6B4E] focus:ring-2 focus:ring-[#1E6B4E]/20 transition-all"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={resetState === 'sending'}
                      className="w-full py-3 bg-[#1E6B4E] text-white font-semibold rounded-full hover:bg-[#165a40] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {resetState === 'sending' ? S.resetSending : S.resetButton}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Footer */}
            <p className="text-center text-sm text-[#546E5C] mt-8">
              {S.noInvite}{' '}
              <Link to="/waitlist" className="text-[#1e6b4e] font-semibold hover:underline transition-colors">
                {S.joinTheWaitlist}
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}