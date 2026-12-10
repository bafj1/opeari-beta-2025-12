import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Helmet } from 'react-helmet-async'
import LogoLink from '../components/common/LogoLink'

export default function ForgotPassword() {
    const [email, setEmail] = useState('')
    const [loading, setLoading] = useState(false)
    const [success, setSuccess] = useState(false)
    const [error, setError] = useState('')

    const handleReset = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)
        setSuccess(false)
        setError('')

        try {
            // Support reset (2026-12-01): emailed reset links are broken
            // vendor-side (SU-574355), so this page collects the same
            // request as the Login panel — a row in
            // password_reset_requests — and Opeari support emails a
            // temporary password through its own pipe. The success
            // state is identical whether or not the email belongs to
            // an account, so nothing here reveals which addresses
            // have one.
            const { error } = await supabase
                .from('password_reset_requests')
                .insert({ email: email.trim().toLowerCase() })
            if (error) {
                console.error('Reset request error:', error)
                setError("We couldn't take your request just now. Please try again, or email support@opeari.com and we'll reset it for you.")
                return
            }
            setSuccess(true)
        } catch (err) {
            console.error('Unexpected error:', err)
            setError("We couldn't take your request just now. Please try again, or email support@opeari.com and we'll reset it for you.")
        } finally {
            setLoading(false)
        }
    }

    return (
        <main className="min-h-screen bg-[#fffaf5] flex">
            <Helmet>
                <title>Forgot Password | Opeari</title>
                <meta name="description" content="Reset your Opeari password." />
            </Helmet>

            {/* Left Panel - Branding */}
            <div className="hidden lg:flex lg:w-[45%] bg-gradient-to-br from-[#1E6B4E] to-[#2d7a5e] p-12 pt-12 flex-col justify-between text-white relative overflow-hidden">
                {/* Decorative circles */}
                <div className="absolute top-20 right-20 w-32 h-32 bg-white/5 rounded-full" />
                <div className="absolute bottom-40 left-10 w-24 h-24 bg-white/5 rounded-full" />

                <div className="relative z-10">
                    {/* Logo */}
                    <Link to="/" className="flex items-center gap-2 mb-12 hover:opacity-90 transition-opacity">
                        <img src="/icon.svg" alt="Opeari" className="w-8 h-8 block" style={{ filter: 'brightness(0) invert(1)' }} />
                        <span className="text-xl font-bold text-white">Opeari</span>
                    </Link>

                    <h2 className="text-3xl font-bold mb-4" style={{ color: '#F9E3D2' }}>
                        Don't worry, it happens.
                    </h2>
                    <p className="text-white text-opacity-90 text-lg">
                        We'll help you get back to your village in no time.
                    </p>
                </div>

                {/* Mascot */}
                <img src="/opeari-welcome-green.webp" alt="Opeari mascot" className="w-40 h-40 object-contain self-center opacity-90" />
            </div>

            {/* Right Panel */}
            <div className="flex-1 flex flex-col items-center justify-center relative bg-[#fffaf5] p-6">
                <nav className="absolute top-0 right-0 w-full flex justify-end items-center gap-8 p-6 pr-8">
                    {/* Logo home link — the branding panel that carries
                        it is desktop-only, so on phone this nav is the
                        way home. Hidden on lg, where the left panel
                        already shows it. */}
                    <LogoLink className="lg:hidden mr-auto" />
                    <Link to="/login" className="text-sm text-[#1e6b4e] font-medium hover:underline">Back to Login</Link>
                </nav>

                <div className="w-full max-w-md bg-white rounded-[24px] shadow-[0_10px_32px_rgba(30,107,78,0.14)] border border-[#8BD7C7] p-8 mt-12 lg:mt-0">
                    <div className="mb-6">
                        <h1 className="text-2xl font-bold text-[#1E6B4E] mb-2">Forgot your password?</h1>
                        <p className="text-[#5a6e5a]">We'll email a temporary password to that address. When you sign in with it, we'll ask you to choose your own password.</p>
                    </div>

                    {success ? (
                        <div className="bg-green-50 border border-green-200 text-[#1e6b4e] px-6 py-6 rounded-xl text-center animate-in fade-in duration-300">
                            <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4 text-green-600">
                                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                                </svg>
                            </div>
                            <p className="font-bold text-lg mb-2">Request received</p>
                            <p className="text-sm opacity-90 mb-6">If an account matches <span className="font-semibold">{email}</span>, a temporary password is on its way to it.</p>
                            <Link to="/login" className="block w-full py-3 bg-[#1E6B4E] text-white font-semibold rounded-xl hover:bg-[#165a40] transition-colors">
                                Return to Login
                            </Link>
                        </div>
                    ) : (
                        <form onSubmit={handleReset} className="space-y-6">
                            {error && (
                                <div className="bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded-xl text-sm" role="alert">
                                    {error}
                                </div>
                            )}
                            <div>
                                <label className="block text-sm font-medium text-[#1E6B4E] mb-2">Email address</label>
                                <input
                                    type="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    required
                                    className="w-full px-4 py-3 rounded-xl border border-[#546E5C] text-[#1E6B4E] placeholder-[#546E5C] focus:outline-none focus:border-[#1E6B4E] focus:ring-2 focus:ring-[#1E6B4E]/20 transition-all"
                                    placeholder="you@example.com"
                                />
                            </div>
                            <button
                                type="submit"
                                disabled={loading}
                                className="w-full h-12 bg-[#1E6B4E] text-white font-semibold rounded-xl hover:bg-[#165a40] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                            >
                                {loading && (
                                    <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                    </svg>
                                )}
                                {loading ? 'Sending request...' : 'Email me a temporary password'}
                            </button>
                            <div className="text-center">
                                <Link to="/login" className="text-sm text-[#5a6e5a] hover:text-[#1E6B4E] font-medium">Cancel</Link>
                            </div>
                        </form>
                    )}
                </div>
            </div>
        </main>
    )
}
