import { Link } from 'react-router-dom'
import { ClipboardList, Camera, FileText, Shield, Lock, Users } from 'lucide-react'
import { Helmet } from 'react-helmet-async'

// --- LOCAL COMPONENTS ---

function FeatureCard({ icon, title, description }: { icon: React.ReactNode, title: string, description: string }) {
  return (
    <div className="group">
      {/* Increased icon container size and spacing per polish request */}
      <div className="w-14 h-14 bg-[#F8C3B3]/30 rounded-2xl flex items-center justify-center mb-5 group-hover:bg-[#F8C3B3]/50 transition-colors">
        {/* Slightly larger icon */}
        <div className="[&>svg]:w-7 [&>svg]:h-7 text-[#1E6B4E]">
          {icon}
        </div>
      </div>
      <h3 className="text-[#1E6B4E] font-semibold mb-3 text-lg">{title}</h3>
      <p className="text-[#1E6B4E] text-sm sm:text-base leading-relaxed">{description}</p>
    </div>
  )
}

function StepCard({ number, image, title, description }: { number: string, image: string, title: string, description: string }) {
  return (
    <div className="text-center group">
      <div className="relative mb-6 inline-block">
        <div className="absolute inset-0 bg-[#8bd7c7]/10 rounded-full scale-90 opacity-0 group-hover:opacity-100 group-hover:scale-110 transition-all duration-500" />
        <img
          src={image}
          alt={title}
          className="w-24 h-24 sm:w-32 sm:h-32 mx-auto object-contain relative z-10 hover:-translate-y-1 transition-transform duration-300"
          loading="lazy"
        />
      </div>
      <div className="flex flex-col items-center">
        <span className="text-[#8bd7c7] text-sm font-bold tracking-widest uppercase mb-2">{number}</span>
        <h3 className="text-[#1E6B4E] text-xl font-semibold mb-3">{title}</h3>
        <p className="text-[#1E6B4E] text-sm sm:text-base leading-relaxed max-w-xs mx-auto">{description}</p>
      </div>
    </div>
  )
}

type PainPointVariant = 'coral' | 'mint' | 'yellow' | 'neutral';

function PainPointCard({ title, variant = 'neutral' }: { title: string, variant?: PainPointVariant }) {
  // Define subtle tint colors for hover states
  const hoverStyles = {
    coral: 'hover:bg-[#F8C3B3]/10 hover:border-[#F8C3B3]/50',
    mint: 'hover:bg-[#8bd7c7]/10 hover:border-[#8bd7c7]/50',
    yellow: 'hover:bg-[#F9E3D2]/30 hover:border-[#F9E3D2]', // Peach/Yellow tone
    neutral: 'hover:bg-[#e8f5f0]/60 hover:border-[#1E6B4E]/30',
  };

  return (
    <div className={`bg-white rounded-[24px] p-6 border border-[#8BD7C7]/60 hover:shadow-[0_10px_32px_rgba(30,107,78,0.14)] hover:-translate-y-1 transition-all duration-300 h-full flex items-center justify-center text-center ${hoverStyles[variant]}`}>
      <p className="text-[#1E6B4E] text-base font-medium">{title}</p>
    </div>
  )
}

// --- MAIN PAGE ---

export default function Home() {
  return (
    <main className="bg-[#fffaf5] font-sans min-h-screen">
      <Helmet>
        <title>Opeari - Every family needs a village. Opeari builds yours.</title>
        <meta name="description" content="Caregivers join through referrals from families they've cared for. Local families and caregivers are introduced through people who know them — and every session includes live Care Updates and an end-of-care summary." />

        {/* Open Graph */}
        <meta property="og:title" content="Opeari - Every family needs a village. Opeari builds yours." />
        <meta property="og:description" content="Caregivers join through referrals from families they've cared for. Local families and caregivers are introduced through people who know them — and every session includes live Care Updates and an end-of-care summary." />
        <meta property="og:image" content="https://opeari.com/og-image.png" />
        <meta property="og:url" content="https://opeari.com/" />

        {/* Twitter */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Opeari - Every family needs a village. Opeari builds yours." />
        <meta name="twitter:description" content="Caregivers join through referrals from families they've cared for. Local families and caregivers are introduced through people who know them — and every session includes live Care Updates and an end-of-care summary." />
        <meta name="twitter:image" content="https://opeari.com/og-image.png" />
      </Helmet>

      {/*
        SECTION 1: HERO
        Layout: Split Content / Image
      */}
      <section className="pt-32 pb-16 sm:pt-40 sm:pb-24 overflow-hidden">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="flex flex-col md:flex-row items-center gap-12 lg:gap-20">
            {/* Left Content */}
            <div className="flex-1 text-center md:text-left">
              <p className="text-sm font-bold tracking-[0.2em] text-[#1E6B4E]/70 mb-4">
                A PRIVATE CHILDCARE NETWORK · SOUTH BAY
              </p>
              <h1 className="text-4xl sm:text-5xl lg:text-5xl font-bold text-[#1E6B4E] leading-[1.1] mb-6 font-display max-w-[12em] mx-auto md:mx-0">
                Every family needs a village. Opeari builds yours.
              </h1>

              <p className="text-lg sm:text-xl text-[#1E6B4E]/80 mb-10 max-w-xl mx-auto md:mx-0 leading-relaxed font-medium">
                Caregivers join through referrals from families they've cared for. Local families and caregivers are introduced through people who know them — and every session includes live Care Updates and an end-of-care summary.
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center md:justify-start gap-4">
                <Link
                  to="/waitlist"
                  className="inline-flex items-center justify-center h-12 sm:h-14 px-8 rounded-full bg-[#F8C3B3] text-[#1E6B4E] font-bold text-lg hover:bg-[#f0b5a5] hover:-translate-y-0.5 transition-all duration-300 shadow-sm hover:shadow-md"
                >
                  Join the waitlist
                </Link>
                <Link
                  to="/refer-a-caretaker"
                  className="inline-flex items-center justify-center h-12 sm:h-14 px-8 rounded-full bg-white text-[#1E6B4E] font-bold text-lg border border-[#1E6B4E]/30 hover:bg-[#f0f9f6] hover:-translate-y-0.5 transition-all duration-300"
                >
                  Refer a caregiver you trust
                </Link>
              </div>

              <p className="mt-8 text-sm sm:text-base text-[#1E6B4E]/70 font-medium">
                Private network · Family referrals · Personal introductions — No public directory. No browsing strangers.
              </p>
            </div>

            {/* Right Image */}
            <div className="flex-1 w-full max-w-[500px] lg:max-w-none relative">
              {/* Removed white card wrapper. Applied floating animation directly. */}
              <div className="animate-float">
                <img
                  src="/opeari-village-hero.webp"
                  alt="Families and sitters with Opeari"
                  className="w-full h-auto drop-shadow-xl" // Added drop-shadow for depth without card
                  loading="eager"
                />
              </div>
              {/* Decorative blobs */}
              <div className="absolute -z-10 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[120%] h-[120%] bg-[#8bd7c7]/10 rounded-full blur-3xl pointer-events-none" />
            </div>
          </div>
        </div>
      </section>

      {/*
        SECTION 1B: GUIDED ENTRY
        "What do you need?" — three doors a visitor can actually
        walk through: the family waitlist, the caregiver waitlist
        (referral-gated), and the referral form itself.
      */}
      <section className="pb-20 sm:pb-24 -mt-2">
        <div className="max-w-6xl mx-auto px-6">
          <h2 className="text-2xl sm:text-3xl font-bold text-[#1E6B4E] mb-8 text-center font-display">What do you need?</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto">
            <div className="bg-white rounded-[24px] border border-[#8BD7C7] p-7 shadow-[0_6px_20px_rgba(30,107,78,0.10)] flex flex-col">
              <h3 className="text-[#1E6B4E] font-semibold text-xl mb-3">I need care</h3>
              <p className="text-[#1E6B4E] text-sm sm:text-base leading-relaxed mb-6">
                Join the waitlist and tell us what you need. While we're small, our team personally helps local families and referred sitters find each other.
              </p>
              <Link
                to="/waitlist"
                className="mt-auto inline-flex items-center justify-center h-11 px-6 rounded-full bg-[#1E6B4E] text-white font-semibold hover:bg-[#174f3a] hover:-translate-y-0.5 transition-all duration-300 self-start"
              >
                Join the waitlist
              </Link>
            </div>
            <div className="bg-white rounded-[24px] border border-[#8BD7C7] p-7 shadow-[0_6px_20px_rgba(30,107,78,0.10)] flex flex-col">
              <h3 className="text-[#1E6B4E] font-semibold text-xl mb-3">I offer care</h3>
              <p className="text-[#1E6B4E] text-sm sm:text-base leading-relaxed mb-6">
                Caregivers join through a referral from a family they've cared for. Start on the waitlist, name a family who can vouch for you, and we review every referral personally.
              </p>
              <Link
                to="/waitlist?role=caregiver"
                className="mt-auto inline-flex items-center justify-center h-11 px-6 rounded-full bg-[#F8C3B3] text-[#1E6B4E] font-semibold hover:bg-[#f0b5a5] hover:-translate-y-0.5 transition-all duration-300 self-start"
              >
                Start on the waitlist
              </Link>
            </div>
            <div className="bg-white rounded-[24px] border border-[#8BD7C7] p-7 shadow-[0_6px_20px_rgba(30,107,78,0.10)] flex flex-col">
              <h3 className="text-[#1E6B4E] font-semibold text-xl mb-3">I know a great caregiver</h3>
              <p className="text-[#1E6B4E] text-sm sm:text-base leading-relaxed mb-6">
                Know a babysitter, nanny, or doula your friends would love? Refer them — it takes about 20 seconds, and we review every referral personally.
              </p>
              <Link
                to="/refer-a-caretaker"
                className="mt-auto inline-flex items-center justify-center h-11 px-6 rounded-full bg-white text-[#1E6B4E] font-semibold border border-[#1E6B4E]/40 hover:bg-[#f0f9f6] hover:-translate-y-0.5 transition-all duration-300 self-start"
              >
                Refer a caregiver
              </Link>
            </div>
          </div>

          {/* Care kinds — the locked tagline over the canonical
              taxonomy labels, with the availability honesty rider. */}
          <div className="text-center mt-16">
            <h3 className="text-2xl sm:text-3xl font-bold text-[#1E6B4E] mb-6 font-display">Built for every stage of care.</h3>
            <div className="flex flex-wrap justify-center gap-3 max-w-3xl mx-auto">
              {['Babysitting', 'Nanny', 'Birth doula', 'Postpartum doula', 'Night nurse', 'Pet care', 'Live-in nanny'].map((label) => (
                <span key={label} className="inline-flex items-center px-4 py-2 rounded-full bg-white border border-[#8BD7C7] text-[#1E6B4E] text-sm font-semibold">
                  {label}
                </span>
              ))}
            </div>
            <p className="text-[#1E6B4E]/70 text-sm mt-6">Caregiver availability varies by neighborhood and care needs.</p>
          </div>
        </div>
      </section>

      {/*
        SECTION 2: PAIN POINTS
        "Sound familiar?"
      */}
      <section className="py-20 sm:py-24 bg-white/50 border-y border-[#8BD7C7]/40">
        <div className="max-w-6xl mx-auto px-6">
          <div className="text-center max-w-2xl mx-auto mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-[#1E6B4E] mb-4">Sound familiar?</h2>
            <p className="text-[#1E6B4E] text-lg">Parenting wasn't meant to be done alone.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            <PainPointCard title="Care details scattered across three text threads." variant="coral" />
            <PainPointCard title="Work trip next week. Is the sitter confirmed?" variant="mint" />
            <PainPointCard title="No idea how the day is going until you're home." variant="yellow" />
            <PainPointCard title="Allergies on a sticky note. Nap time in a voicemail." variant="neutral" />
          </div>

          <p className="text-center text-[#1E6B4E] mt-12 max-w-2xl mx-auto text-sm sm:text-base">
            Opeari keeps the whole day of care — the plan, the updates, and the summary — in one calm place.
          </p>
        </div>
      </section>

      {/*
        SECTION 3: HOW IT WORKS
        "Three simple steps"
      */}
      <section className="py-20 sm:py-24">
        <div className="max-w-6xl mx-auto px-6">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-[#1E6B4E] mb-4">How it works</h2>
            <p className="text-[#1E6B4E] text-lg">Three simple steps, from invite to summary.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-12 lg:gap-16">
            <StepCard
              number="STEP 1"
              image="/opeari-explore.webp"
              title="Get invited"
              description="Join through someone who knows you — a friend, a neighbor, or a sitter you already love."
            />
            <StepCard
              number="STEP 2"
              image="/opeari-match.webp"
              title="Confirm your care"
              description="Send the request, your sitter confirms, and the care details live in one place — shared securely, only with them."
            />
            <StepCard
              number="STEP 3"
              image="/opeari-happy.webp"
              title="Follow the day"
              description="See updates and photos during the day, and get a simple summary when it's over."
            />
          </div>

          {/* Proof — one real session, stated plainly. First care ran
              end to end on Nov 29, 2026 (Breada's own family + her
              referred sitter). No counts beyond that day are claimed. */}
          <div className="max-w-3xl mx-auto mt-16 bg-white rounded-[24px] border border-[#8BD7C7] shadow-[0_6px_20px_rgba(30,107,78,0.10)] px-7 py-6 text-center">
            <p className="text-[#1E6B4E] text-base sm:text-lg leading-relaxed">
              <span className="font-bold">It&rsquo;s already happening.</span>{' '}
              On November 29, 2026, a local family ran their first care through Opeari end to end — 7 live updates, 2 photos, and a written summary when the day ended.
            </p>
          </div>

          <p className="text-center mt-14">
            <Link to="/how-it-works" className="text-[#1E6B4E] font-semibold underline underline-offset-4 hover:opacity-70 transition-opacity">
              More about how it works
            </Link>
          </p>
        </div>
      </section>

      {/*
        SECTION 3B: THE STORY, PLAINLY (Build #2)
        Find-vs-manage, the money line, and the sitter pitch — what
        Opeari is and is not, in the open, before the feature grid.
      */}
      <section className="py-20 sm:py-24 bg-[#1E6B4E]/5 border-y border-[#8BD7C7]/40">
        <div className="max-w-6xl mx-auto px-6">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <h2 className="text-3xl sm:text-4xl font-bold text-[#1E6B4E] mb-4">Not a marketplace. Your people, organized.</h2>
            <p className="text-[#1E6B4E] text-lg leading-relaxed">
              Opeari doesn&rsquo;t match you with strangers. It helps you run care with the sitters and families already in your life — the plan, the updates, and the summary in one place. And while we&rsquo;re small, the Opeari team personally helps local families and sitters find each other.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl mx-auto">
            <div className="bg-white rounded-[24px] border border-[#8BD7C7] p-7 shadow-[0_6px_20px_rgba(30,107,78,0.10)]">
              <h3 className="text-[#1E6B4E] font-semibold text-xl mb-3">For families</h3>
              <p className="text-[#1E6B4E] text-sm sm:text-base leading-relaxed">
                Sitters set their own rates, and you see the rate and the total for the time you book before you confirm. You pay your sitter directly.
              </p>
            </div>
            <div className="bg-white rounded-[24px] border border-[#8BD7C7] p-7 shadow-[0_6px_20px_rgba(30,107,78,0.10)]">
              <h3 className="text-[#1E6B4E] font-semibold text-xl mb-3">For sitters</h3>
              <p className="text-[#1E6B4E] text-sm sm:text-base leading-relaxed">
                Your rate, your terms. You set your rate and your availability, and the families who reach you already know you — or know someone who does. Endorsements come from people who have actually trusted you with their kids. And if a family cancels within 24 hours of a booking, we recommend they send you an hour at your rate as a courtesy, paid directly to you.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/*
        SECTION 4: FEATURES
        "Why families love Opeari"
      */}
      <section className="py-20 sm:py-24 bg-white border-y border-[#8BD7C7]/40">
        <div className="max-w-6xl mx-auto px-6">
          <h2 className="text-3xl sm:text-4xl font-bold text-[#1E6B4E] mb-16 text-center">Why families love Opeari</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-8 lg:gap-y-12">
            <FeatureCard
              icon={<ClipboardList className="w-6 h-6 text-[#1E6B4E]" />}
              title="Care details in one place"
              description="Allergies, routines, nap times, and house notes — gathered once and shared with your sitter every time."
            />
            <FeatureCard
              icon={<Camera className="w-6 h-6 text-[#1E6B4E]" />}
              title="Updates and photos"
              description="Arrival, meals, naps, and photos during the day — so you can see the day as it happens."
            />
            <FeatureCard
              icon={<FileText className="w-6 h-6 text-[#1E6B4E]" />}
              title="A summary after"
              description="When the day ends, you get a simple summary: what they ate, how they slept, how it went."
            />
            <FeatureCard
              icon={<Shield className="w-6 h-6 text-[#1E6B4E]" />}
              title="Trusted Network"
              description="Every family joins through someone who knows them. Trust starts with your own circle."
            />
            <FeatureCard
              icon={<Lock className="w-6 h-6 text-[#1E6B4E]" />}
              title="Safe & Secure"
              description="Your address and home details are shared only with your confirmed sitter, closer to the day — never on a public profile."
            />
            <FeatureCard
              icon={<Users className="w-6 h-6 text-[#1E6B4E]" />}
              title="Your village, your people"
              description="The sitters and families you trust stay in one place, so the next care request takes seconds to set up."
            />
          </div>
        </div>
      </section>

      {/*
        SECTION 5: FINAL CTA
      */}
      <section className="py-24 sm:py-32 bg-[#1E6B4E]/5 relative overflow-hidden">
        {/* Background pear decoration */}
        <img
          src="/pears-entering.webp"
          alt=""
          className="absolute -bottom-10 -left-10 w-48 opacity-20 pointer-events-none"
        />

        <div className="max-w-4xl mx-auto px-6 text-center relative z-10">
          <h2 className="text-4xl sm:text-5xl font-bold text-[#1E6B4E] mb-6">Ready for calmer childcare?</h2>
          <p className="text-lg sm:text-xl text-[#1E6B4E] mb-10">
            Opeari is invite-only. Join the waitlist, and we&rsquo;ll reach out personally as spots open.
          </p>
          <Link
            to="/waitlist"
            className="inline-flex items-center justify-center h-12 sm:h-14 px-8 rounded-full bg-[#F8C3B3] text-[#1E6B4E] font-semibold hover:bg-[#f0b5a5] hover:-translate-y-0.5 transition-all duration-300 shadow-sm hover:shadow-md"
          >
            Join the waitlist
          </Link>
        </div>
      </section>

    </main>
  )
}
