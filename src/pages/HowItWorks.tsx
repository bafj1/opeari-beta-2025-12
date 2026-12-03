import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';

const steps = [
    {
        number: 'Step 1',
        image: '/opeari-explore.webp',
        title: 'Get invited by someone who knows you',
        body: 'Opeari starts with your own circle. A friend, a neighbor, or a sitter you already love invites you in — that invitation is the trust model. There are no public profiles and no browsing strangers.',
    },
    {
        number: 'Step 2',
        image: '/opeari-match.webp',
        title: 'Confirm your care',
        body: 'Send a childcare request to a sitter in your circle — the date, the times, the kids. When they confirm, the care details come together in one place: allergies, routines, nap times, and house notes, gathered once. Your address and home details are shared securely with your confirmed sitter, closer to the day — not before.',
    },
    {
        number: 'Step 3',
        image: '/opeari-happy.webp',
        title: 'Follow the day',
        body: 'During the day, your sitter confirms arrival and shares updates and photos as the day goes. When it is over, you get a simple summary — what they ate, how they slept, how it went.',
    },
];

export default function HowItWorks() {
    return (
        <main className="bg-[#fffaf5] font-sans min-h-screen">
            <Helmet>
                <title>How It Works | Opeari</title>
                <meta name="description" content="Three steps: get invited by someone who knows you, confirm your care with secure care details, then follow the day with updates and photos — and a summary after." />

                {/* Open Graph */}
                <meta property="og:title" content="How It Works | Opeari" />
                <meta property="og:description" content="Three steps: get invited by someone who knows you, confirm your care with secure care details, then follow the day with updates and photos — and a summary after." />
                <meta property="og:image" content="https://opeari.com/og-image.png" />
                <meta property="og:url" content="https://opeari.com/how-it-works" />

                {/* Twitter */}
                <meta name="twitter:card" content="summary_large_image" />
                <meta name="twitter:title" content="How It Works | Opeari" />
                <meta name="twitter:description" content="Three steps: get invited by someone who knows you, confirm your care with secure care details, then follow the day with updates and photos — and a summary after." />
                <meta name="twitter:image" content="https://opeari.com/og-image.png" />
            </Helmet>

            {/* Hero */}
            <section className="px-6 pt-32 pb-16 md:pt-40 md:pb-20 text-center">
                <div className="max-w-3xl mx-auto">
                    <h1 className="text-4xl md:text-5xl font-bold text-[#1e6b4e] mb-6">How It Works</h1>
                    <p className="text-lg md:text-xl text-[#4A6163] leading-relaxed">
                        Every family needs a village. Opeari builds yours — three steps, from invite to summary.
                    </p>
                </div>
            </section>

            {/* Steps */}
            <section className="px-6 py-16 bg-white border-y border-[#8BD7C7]/40">
                <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-12 lg:gap-16">
                    {steps.map((step) => (
                        <div key={step.number} className="text-center group">
                            <div className="relative mb-6 inline-block">
                                <div className="absolute inset-0 bg-[#8bd7c7]/10 rounded-full scale-90 opacity-0 group-hover:opacity-100 group-hover:scale-110 transition-all duration-500" />
                                <img
                                    src={step.image}
                                    alt={step.title}
                                    className="w-24 h-24 sm:w-32 sm:h-32 mx-auto object-contain relative z-10"
                                    loading="lazy"
                                />
                            </div>
                            <span className="block text-[#8bd7c7] text-sm font-bold tracking-widest uppercase mb-2">{step.number}</span>
                            <h2 className="text-[#1E6B4E] text-xl font-semibold mb-3">{step.title}</h2>
                            <p className="text-[#1E6B4E] text-sm sm:text-base leading-relaxed max-w-xs mx-auto">{step.body}</p>
                        </div>
                    ))}
                </div>
            </section>

            {/* Concierge note */}
            <section className="px-6 py-16">
                <div className="max-w-3xl mx-auto bg-white border border-[#1e6b4e]/10 rounded-3xl p-8 md:p-10 text-center shadow-sm">
                    <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Starting personally</h2>
                    <p className="text-[#4A6163] leading-relaxed">
                        Early on, our team personally connects families and sitters as Opeari opens in each neighborhood. It is slower on purpose — every first booking should feel easy, and every sitter should arrive already trusted by someone.
                    </p>
                </div>
            </section>

            {/* What it costs (Build #2: the money line, stated plainly) */}
            <section className="px-6 pb-16">
                <div className="max-w-3xl mx-auto bg-white border border-[#1e6b4e]/10 rounded-3xl p-8 md:p-10 text-center shadow-sm">
                    <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">What it costs</h2>
                    <p className="text-[#4A6163] leading-relaxed">
                        Sitters set their own rates. Before you send a request, you see the rate and the total for the time you&rsquo;re booking — and families pay their sitter directly. Opeari is free while we start: no cut of anyone&rsquo;s care pay. If plans change, cancelling more than 24 hours ahead costs nothing; within 24 hours of the start, we recommend the family send the sitter one hour at her rate as a courtesy, paid directly to her.
                    </p>
                </div>
            </section>

            {/* CTA */}
            <section className="px-6 py-20 bg-[#1E6B4E]/5 text-center">
                <div className="max-w-2xl mx-auto">
                    <h2 className="text-3xl md:text-4xl font-bold text-[#1E6B4E] mb-4">Ready for calmer childcare?</h2>
                    <p className="text-lg text-[#1E6B4E] mb-10">
                        Join the waitlist — we're inviting families and sitters in personally, a few at a time.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
                        <Link
                            to="/waitlist"
                            className="inline-flex items-center justify-center h-12 px-8 rounded-full bg-[#F8C3B3] text-[#1E6B4E] font-bold hover:bg-[#f0b5a5] transition-colors shadow-sm"
                        >
                            Join the Waitlist
                        </Link>
                        <Link
                            to="/faq"
                            className="inline-flex items-center justify-center h-12 px-8 rounded-full bg-white text-[#1E6B4E] font-bold border border-[#1E6B4E]/20 hover:bg-[#f0f9f6] transition-colors"
                        >
                            Read the FAQ
                        </Link>
                    </div>
                </div>
            </section>
        </main>
    );
}
