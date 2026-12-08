import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { useState } from 'react';

// FAQ Data
const faqCategories = [
    {
        title: "What Opeari Is / Isn't",
        questions: [
            {
                q: "What is Opeari?",
                a: "Opeari is a private network that helps you build a support system with people you already know. Instead of searching strangers’ profiles, you use Opeari to organize care with friends, neighbors, and trusted connections. It’s a tool for coordinating care with your village — the people you already know and trust — not a job board."
            },
            {
                q: "Is Opeari a marketplace or an agency?",
                a: "Neither. A marketplace sells access to strangers, and an agency manages caregivers for you. Opeari gives you the tools to manage your own network directly, without middleman fees or restrictive contracts. You stay in control of who you work with and how you arrange care."
            },
            {
                q: "How is this different from Facebook groups or texting friends?",
                a: "Facebook groups are chaotic and public, often filled with noise and unverified strangers. Text threads are great for quick chats but terrible for managing schedules and recurring needs. Opeari creates a calm, organized space specifically designed for the logistics of care, ensuring nothing slips through the cracks."
            }
        ]
    },
    {
        title: "Trust & Safety",
        questions: [
            {
                q: "How does trust work on Opeari?",
                a: "Trust on Opeari is built on context, not just ratings. You see exactly how you are connected to a caregiver—whether they are a friend’s nanny, a neighbor, or someone vouched for by your community. This transparency lets you make decisions based on real-world relationships, which is the strongest signal of safety."
            },
            {
                q: "Are background checks required?",
                a: "Opeari does not perform background checks. Members join through an invitation or a referral from someone who knows them, and families and caregivers here coordinate with people from their own trusted circles. If you would like a background check on someone you connect with, you can arrange one yourself."
            },
            {
                q: "What safety tools exist today vs what’s coming later?",
                a: "Today, safety on Opeari is the transparency of your network—seeing who knows whom, and how. Opeari does not run background checks or identity verification, and no profile badge means a check has been completed. If that ever changes, we will say exactly what a check covers before anyone relies on it."
            }
        ]
    },
    {
        title: "How It Works",
        questions: [
            {
                q: "Do I need a nanny share to use Opeari?",
                a: "No — and there is no nanny-share feature on Opeari today. Families use Opeari to coordinate care with a sitter they already know: a date night, a work trip, a regular afternoon. One sitter, your kids, a clear plan."
            },
            {
                q: "What if I don't know anyone yet?",
                a: "Opeari starts with the people already in your life — the sitter you love, the friend who can vouch for theirs. Early on, our team personally helps connect families and sitters. And inviting even one person you trust is enough to start your circle."
            },
            {
                q: "How does care work on Opeari?",
                a: "You send a childcare request to a sitter in your circle with the date, the times, and the kids. When they confirm, the care details live in one place — allergies, routines, and house notes included. During the day you get updates and photos, and a summary when it is over."
            },
            {
                q: "Can caregivers join Opeari?",
                a: "Yes. Caregivers can create profiles, connect with families in their network, and manage their own schedules. Opeari treats caregivers as professionals, not commodities — you set your own terms and work directly with families."
            }
        ]
    },
    {
        title: "Beta & Access",
        questions: [
            {
                q: "Who can join Opeari right now?",
                a: "We are currently in a private beta, opening access to select communities and neighborhoods on a rolling basis. This allows us to ensure a high density of connections and a quality experience for early members. You can join the waitlist to be notified when your area opens up."
            },
            {
                q: "What does “beta” mean for features and access?",
                a: "Beta means the core features are working, but we are still polishing and adding new tools every week. You might encounter small bugs or changing layouts as we improve. Your feedback is critical during this time—you are helping shape the future of the platform."
            }
        ]
    },
    {
        title: "Cost",
        questions: [
            {
                q: "Is Opeari free? What does it cost?",
                a: "Opeari is currently free for early access members during our beta period. If we introduce paid plans later, we will explain exactly what they include before anything changes for you. The core tools for coordinating care with your own circle will stay accessible to families and caregivers."
            },
            {
                q: "How do payments work?",
                a: "Caregivers set their own rates. When you send a request, you see the rate and the total for the time you're booking before you confirm. Families pay caregivers directly — Opeari doesn't process payments yet, and during beta Opeari is free and takes no cut of care pay."
            },
            {
                q: "What happens if someone cancels?",
                a: "Life happens — cancel as early as you can, and the other person is told right away. If a family cancels within 24 hours of the start, we recommend they send the caregiver one hour at her rate for the held time, as a courtesy — paid directly, for example by Venmo or Zelle. Cancelling earlier costs nothing. Payments happen directly between you for now, so Opeari can't enforce the courtesy and doesn't collect it — but caregivers remember the families who send it."
            }
        ]
    }
];

const FAQItem = ({ question, answer, id }: { question: string; answer: string; id: string }) => {
    const [isOpen, setIsOpen] = useState(false);

    return (
        <div className="border border-[#1e6b4e]/10 rounded-2xl bg-white overflow-hidden transition-all duration-200">
            <button
                className="w-full relative flex items-center justify-between p-6 text-left focus:outline-none focus:bg-[#f8fcfb]"
                onClick={() => setIsOpen(!isOpen)}
                aria-expanded={isOpen}
                aria-controls={`faq-answer-${id}`}
                id={`faq-btn-${id}`}
            >
                <span className="text-lg font-bold text-[#1e6b4e] pr-8">{question}</span>
                <span className={`flex-shrink-0 w-8 h-8 rounded-full bg-[#8bd7c7]/20 flex items-center justify-center text-[#1e6b4e] transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                </span>
            </button>
            <div
                id={`faq-answer-${id}`}
                role="region"
                aria-labelledby={`faq-btn-${id}`}
                className={`transition-all duration-300 ease-in-out ${isOpen ? 'max-h-[1000px] opacity-100' : 'max-h-0 opacity-0'}`}
            >
                <div className="p-6 pt-0 text-[#4A6163] leading-relaxed">
                    {answer}
                </div>
            </div>
        </div>
    );
};

const FAQ = () => {
    return (
        <>
            <Helmet>
                <title>FAQ | Opeari</title>
                <meta
                    name="description"
                    content="Common questions about Opeari — how it works, trust and safety, and coordinating care with people you already know."
                />
                <meta property="og:title" content="FAQ | Opeari" />
                <meta
                    property="og:description"
                    content="Common questions about Opeari — how it works, trust and safety, and coordinating care with people you already know."
                />
                <meta property="og:url" content="https://opeari.com/faq" />
                <meta property="og:image" content="https://opeari.com/opeari-village-hero.png" />
                <meta name="twitter:card" content="summary_large_image" />
                <meta name="twitter:title" content="FAQ | Opeari" />
                <meta
                    name="twitter:description"
                    content="Common questions about Opeari — how it works, trust and safety, and coordinating care with people you already know."
                />
                <meta name="twitter:image" content="https://opeari.com/opeari-village-hero.png" />
            </Helmet>

            {/* Hero */}
            <section className="bg-[#fffaf5] px-6 py-16 md:py-20 text-center">
                <div className="max-w-4xl mx-auto">
                    <h1 className="text-3xl md:text-5xl font-bold text-[#1e6b4e] mb-6">Frequently Asked Questions</h1>
                    <p className="text-lg text-[#4A6163] max-w-2xl mx-auto">
                        Everything you need to know about coordinating care with people you already trust.
                    </p>
                </div>
            </section>

            {/* Questions Grid */}
            <section className="px-6 py-16 bg-white min-h-screen relative">
                <div className="max-w-3xl mx-auto space-y-12">

                    {/* Beta Note */}
                    <div className="bg-[#fffaf5] border border-[#1e6b4e]/10 rounded-2xl p-8 relative z-0">
                        <h2 className="text-xl font-bold text-[#1e6b4e] mb-4">A quick note about beta</h2>
                        <div className="text-[#4A6163] leading-relaxed space-y-4">
                            <p>
                                During beta, we’re focused on the care itself — helping families coordinate care with sitters they already know and trust: clear care details before, updates during, and a summary after. Our team personally connects early families and sitters while we start small.
                            </p>
                            <p>
                                We’ll always be clear about what’s live and what’s still being built.
                            </p>
                        </div>
                    </div>

                    {faqCategories.map((category, catIdx) => (
                        <div key={catIdx}>
                            <h2 className="text-xl font-bold text-[#1e6b4e]/80 mb-6 uppercase tracking-wide text-sm pl-2 border-l-4 border-[#8bd7c7]">
                                {category.title}
                            </h2>
                            <div className="space-y-4">
                                {category.questions.map((item, qIdx) => (
                                    <FAQItem
                                        key={qIdx}
                                        id={`cat-${catIdx}-q-${qIdx}`}
                                        question={item.q}
                                        answer={item.a}
                                    />
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            </section>

            {/* Contact / CTA */}
            <section className="px-6 py-20 bg-[#f8fcfb] text-center border-t border-[#1e6b4e]/5 relative overflow-hidden">
                <div className="max-w-2xl mx-auto relative z-10">
                    <h2 className="text-2xl md:text-3xl font-bold text-[#1e6b4e] mb-4">Still have questions?</h2>
                    <p className="text-[#4A6163] mb-8">
                        We’re here to help. Reach out to our team or join the waitlist to see exactly how it works.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
                        <Link
                            to="/waitlist"
                            className="bg-[#1e6b4e] text-white px-8 py-3 rounded-full font-bold hover:bg-[#165a40] transition-colors shadow-lg shadow-[#1e6b4e]/20"
                        >
                            Join the waitlist
                        </Link>
                        <a
                            href="mailto:support@opeari.com"
                            aria-label="Email Opeari"
                            className="bg-white text-[#1e6b4e] border border-[#1e6b4e]/20 px-8 py-3 rounded-full font-bold hover:bg-[#f0f9f6] transition-colors"
                        >
                            Get in touch
                        </a>
                    </div>
                </div>
            </section>
        </>
    );
};

export default FAQ;
