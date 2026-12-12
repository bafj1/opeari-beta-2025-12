import { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, Outlet, useParams, useLocation } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/common/ProtectedRoute';
import Loading from './components/common/Loading';
import Header from './components/common/Header';
import Footer from './components/common/Footer';
import MarketingLayout from './layouts/MarketingLayout';
import AppLayout from './layouts/AppLayout';
import RequireAuth from './components/auth/RequireAuth';
import RequireOnboardingComplete from './components/auth/RequireOnboardingComplete';
import ConsentGate from './components/auth/ConsentGate';
import type { ConsentGateStatus } from './components/auth/ConsentGate';
import DevDebugPanel from './components/dev/DevDebugPanel';

// ... (imports)

// Lazy load pages for performance
const Home = lazy(() => import('./pages/Home'));
// ... 
// ... 
// ...

// ...





{/* APP ROUTES (Authenticated) */ }
const HowItWorks = lazy(() => import('./pages/HowItWorks'));

const WhyOpeari = lazy(() => import('./pages/WhyOpeari'));
const FAQ = lazy(() => import('./pages/FAQ'));
const Terms = lazy(() => import('./pages/Terms'));
const Guia = lazy(() => import('./pages/Guia'));
const Privacy = lazy(() => import('./pages/Privacy'));
const Accessibility = lazy(() => import('./pages/Accessibility'));
const Contact = lazy(() => import('./pages/Contact'));
const Waitlist = lazy(() => import('./pages/Waitlist'));
const Login = lazy(() => import('./pages/Login'));
const Invite = lazy(() => import('./pages/Invite'));
const EventInvite = lazy(() => import('./pages/EventInvite'));
const AdminWaitlist = lazy(() => import('./pages/AdminWaitlist'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const AdminMatches = lazy(() => import('./pages/AdminMatches'));
const Matches = lazy(() => import('./pages/Matches'));

const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const UpdatePassword = lazy(() => import('./pages/UpdatePassword'));
const AuthCallback = lazy(() => import('./pages/AuthCallback'));

// Onboarding
const Onboarding = lazy(() => import('./pages/Onboarding'));
const ReferNanny = lazy(() => import('./pages/ReferNanny'));
const FamilyReferralLanding = lazy(() => import('./pages/FamilyReferralLanding'));
const VerificationGate = lazy(() => import('./pages/VerificationGate'));

// V1 Feed Pivot -> Village Home
// const VillageHome = lazy(() => import('./pages/Village/VillageHome.tsx'));

// Legacy / Future Features (Hidden for V1)
const Dashboard = lazy(() => import('./pages/Dashboard.tsx'));
const DiscoverComingSoon = lazy(() => import('./pages/DiscoverComingSoon')); // v1: Discover/Matches parked until there are more people (Matches.tsx kept, unrouted)
const Explore = lazy(() => import('./pages/Explore'));
const Opportunities = lazy(() => import('./pages/Opportunities'));
import { useFeatureFlag } from './lib/featureFlags';
import { useViewer } from './hooks/useViewer';

// Discovery pair gate (2026-12-03): /discover and /matches
// render the real Explore surface only while the family_explore
// flag is on; off (or still answering — flags fail closed) they
// keep rendering the parked page, exactly as before this build.
function DiscoverGate() {
  const flag = useFeatureFlag('family_explore');
  return flag === true ? <Explore /> : <DiscoverComingSoon />;
}

// Caregiver veto (2026-12-08): /care-needs is a parent surface.
// A caregiver-only member (members.role === 'caregiver', the
// app's existing role pattern) who lands here — a typed URL, a
// stale link — is redirected to her own surface, /opportunities,
// instead of the parent page. Parents, dual-role members, and
// every other role render Care Needs exactly as before. While
// the viewer is still loading, render the loading state rather
// than flashing the parent page at a caregiver.
function CareNeedsGate() {
  const { viewer, loading } = useViewer();
  if (loading) return <Loading />;
  if (viewer?.member?.role === 'caregiver') {
    return <Navigate to="/opportunities" replace />;
  }
  return <CareNeeds />;
}
const Profile = lazy(() => import('./pages/Profile'));
const Settings = lazy(() => import('./pages/Settings'));
const MemberProfile = lazy(() => import('./pages/MemberProfile'));
const Messages = lazy(() => import('./pages/Messages'));
const MessagesInbox = lazy(() => import('./pages/MessagesInbox'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const Connections = lazy(() => import('./pages/Connections'));
const CareNeeds = lazy(() => import('./pages/CareNeeds'));
const PlanSit = lazy(() => import('./pages/PlanSit'));
const HouseholdInvite = lazy(() => import('./pages/HouseholdInvite'));
const SitPage = lazy(() => import('./pages/SitPage'));
const SharedSummary = lazy(() => import('./pages/SharedSummary'));
const JobDetail = lazy(() => import('./pages/JobDetail'));
const InviteFriends = lazy(() => import('./pages/InviteFriends'));
// const NannyShare = lazy(() => import('./pages/NannyShare'));

import RouteErrorBoundary from './components/common/RouteErrorBoundary';

// Redirect /profile/:id → /member/:id
function ProfileRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/member/${id}`} replace />;
}

// Caregiver-interest sunset (2026-12-10): one waitlist door. The
// old standalone form wrote a separate caregiver_interest queue
// with no alert or approval path, so /caregiver-interest now
// lands on the real waitlist with Give Care already selected.
// Old links, QR codes, and flyers keep working; only parameters
// the waitlist actually consumes ride along (a referral code, a
// family-referral token, and a valid language), and the role is
// always caregiver — that was this door's whole intent. The
// historical caregiver_interest table and its admin section are
// untouched.
function CaregiverInterestRedirect() {
  const { search, hash } = useLocation();
  const incoming = new URLSearchParams(search);
  const params = new URLSearchParams({ role: 'caregiver' });
  for (const key of ['ref', 'ft']) {
    const value = incoming.get(key);
    if (value) params.set(key, value);
  }
  const lang = incoming.get('lang');
  if (lang === 'en' || lang === 'es') params.set('lang', lang);
  return <Navigate to={`/waitlist?${params.toString()}${hash}`} replace />;
}

// Document title per route, set on EVERY navigation. Many pages carry
// no Helmet of their own, and react-helmet-async does not reliably
// restore a base title when moving from a Helmet page to one without —
// the tab kept the previous page's title ("Job Details | Opeari" while
// looking at Connections). This map is the single source of truth;
// titles match the Helmet titles where a page has one.
const ROUTE_TITLES: { pattern: RegExp; title: string }[] = [
  { pattern: /^\/$/, title: 'Opeari - Every family needs a village. Opeari builds yours.' },
  { pattern: /^\/how-it-works$/, title: 'How It Works | Opeari' },
  { pattern: /^\/why-opeari$/, title: 'Why Opeari | Every family needs a village' },
  { pattern: /^\/faq$/, title: 'FAQ | Opeari' },
  { pattern: /^\/terms$/, title: 'Terms of Use | Opeari' },
  { pattern: /^\/guia$/, title: 'Opeari en español | Opeari' },
  { pattern: /^\/privacy$/, title: 'Privacy Policy | Opeari' },
  { pattern: /^\/accessibility$/, title: 'Opeari - Accessibility Statement' },
  { pattern: /^\/contact$/, title: 'Opeari - Contact Us' },
  { pattern: /^\/waitlist$/, title: 'Opeari - Join the Waitlist' },
  { pattern: /^\/invite$/, title: 'Opeari - Invite Your Village' },
  { pattern: /^\/invite\//, title: 'You are invited | Opeari' },
  { pattern: /^\/login$/, title: 'Opeari - Login' },
  { pattern: /^\/forgot-password$/, title: 'Forgot Password | Opeari' },
  { pattern: /^\/update-password$/, title: 'Set New Password | Opeari' },
  { pattern: /^\/auth\/confirm$/, title: 'Signing You In | Opeari' },
  { pattern: /^\/onboarding$/, title: 'Welcome to Opeari | Opeari' },
  { pattern: /^\/refer-a-caretaker$/, title: 'Refer a Caretaker | Opeari' },
  { pattern: /^\/join-family$/, title: "You've Been Referred | Opeari" },
  { pattern: /^\/verify$/, title: 'Verification | Opeari' },
  { pattern: /^\/admin-waitlist$/, title: 'Waitlist Admin | Opeari' },
  { pattern: /^\/admin-dashboard$/, title: 'Operator Dashboard | Opeari' },
  { pattern: /^\/admin-matches$/, title: 'Match Console | Opeari' },
  { pattern: /^\/my-matches$/, title: 'Matches | Opeari' },
  { pattern: /^\/settings$/, title: 'Settings | Opeari' },
  { pattern: /^\/profile$/, title: 'Profile | Opeari' },
  { pattern: /^\/village$/, title: 'Home | Opeari' },
  { pattern: /^\/matches$/, title: 'Discover | Opeari' },
  { pattern: /^\/discover$/, title: 'Discover | Opeari' },
  { pattern: /^\/opportunities$/, title: 'Care Openings | Opeari' },
  { pattern: /^\/connections$/, title: 'My Village | Opeari' },
  { pattern: /^\/care-needs$/, title: 'Care Needs | Opeari' },
  { pattern: /^\/household-invite$/, title: 'Household Invitation | Opeari' },
  { pattern: /^\/plan$/, title: 'Add a Childcare Need | Opeari' },
  { pattern: /^\/jobs\//, title: 'Job Details | Opeari' },
  { pattern: /^\/sits\//, title: 'Care Details | Opeari' },
  { pattern: /^\/shared-summary\//, title: 'A Care Summary | Opeari' },
  { pattern: /^\/calendar$/, title: 'Calendar | Opeari' },
  { pattern: /^\/notifications$/, title: 'Notifications | Opeari' },
  { pattern: /^\/invite-friends$/, title: 'Invite Friends | Opeari' },
  { pattern: /^\/messages/, title: 'Messages | Opeari' },
  { pattern: /^\/member\//, title: 'Member Profile | Opeari' },
  { pattern: /^\/profile\//, title: 'Member Profile | Opeari' },
];

// Per-route meta description for the public pages, applied on every
// navigation alongside the title above. Crawlers and unfurlers that
// don't run JS get the same values from the route-meta Netlify
// function (netlify/functions/route-meta.js) — keep the two maps in
// step. Descriptions reuse each page's own Helmet copy where a page
// has one. Routes not listed here fall back to the homepage
// description, matching the title fallback above.
const DEFAULT_DESCRIPTION = "Caregivers join through referrals from families they've cared for. Local families and caregivers are introduced through people who know them — and every session includes live Care Updates and an end-of-care summary.";

const ROUTE_META: Record<string, string> = {
  '/': DEFAULT_DESCRIPTION,
  '/waitlist': 'Join the waitlist for Opeari — a private network for coordinating care with the sitters and families you already trust. Every request is reviewed personally.',
  '/why-opeari': 'Why Opeari exists: a calmer way to coordinate care with sitters you already know and trust — no agencies, no strangers, no marketplace.',
  '/faq': 'Common questions about Opeari — how it works, trust and safety, and coordinating care with people you already know.',
  '/how-it-works': 'Three steps: get invited by someone who knows you, confirm your care with secure care details, then follow the day with updates and photos — and a summary after.',
  '/contact': "Contact Opeari support. We're here to help you build your childcare village.",
  '/privacy': 'Privacy Policy for Opeari (Beta). How we collect, use, and protect your data.',
  '/terms': 'Terms of Use for Opeari (Beta). Read our guidelines for building a safe, trusted care network.',
  '/refer-a-caretaker': 'Refer a caretaker you trust to Opeari. It takes about 20 seconds: share their name and one way to reach them, and they decide whether to join.',
  '/join-family': 'A caregiver who knows your family referred you to Opeari — a private network where local families and caregivers are introduced through people who know them.',
  '/login': 'Sign in to Opeari to coordinate care with sitters you already know and trust.',
  '/guia': 'Cómo funciona Opeari y qué aceptas al unirte, explicado en español: la lista de espera, tu tarifa, el día del cuidado, la seguridad y tu privacidad.',
};

function setMetaTag(attr: 'name' | 'property', key: string, content: string) {
  const el = document.querySelector(`meta[${attr}="${key}"]`);
  if (el) el.setAttribute('content', content);
}

function RouteTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const match = ROUTE_TITLES.find(r => r.pattern.test(pathname));
    const title = match ? match.title : 'Opeari - Every family needs a village. Opeari builds yours.';
    document.title = title;
    const description = ROUTE_META[pathname] ?? DEFAULT_DESCRIPTION;
    const pageUrl = pathname === '/' ? 'https://opeari.com/' : `https://opeari.com${pathname}`;
    setMetaTag('name', 'description', description);
    setMetaTag('property', 'og:title', title);
    setMetaTag('property', 'og:description', description);
    setMetaTag('property', 'og:url', pageUrl);
    setMetaTag('property', 'twitter:title', title);
    setMetaTag('property', 'twitter:description', description);
    setMetaTag('property', 'twitter:url', pageUrl);
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute('href', pageUrl);
  }, [pathname]);
  return null;
}

// ... (existing imports)

function App() {
  // Beta feedback (2026-12-10): the ConsentGate's status is lifted
  // here and handed to AppLayout, so the beta agreement renders
  // only once the ConsentGate reports current — never stacked with
  // the re-consent gate, never guessed while it is still checking.
  // (Reports, not proves: the gate's deliberate posture is
  // fail-open, reporting current on a read error or no member row.)
  const [consentStatus, setConsentStatus] = useState<ConsentGateStatus>('checking');
  return (
    <AuthProvider>
      <Router>
        <RouteTitle />
        <ConsentGate onStatusChange={setConsentStatus} />
        <Suspense fallback={<Loading />}>
          <RouteErrorBoundary>
            <Routes>
              {/* PUBLIC ROUTES (Marketing Layout - Forces Guest Header) */}
              <Route element={<MarketingLayout />}>
                <Route path="/" element={<Home />} />
                <Route path="/how-it-works" element={<HowItWorks />} />
                <Route path="/why-opeari" element={<WhyOpeari />} />
                <Route path="/faq" element={<FAQ />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="/guia" element={<Guia />} />
                <Route path="/privacy" element={<Privacy />} />
                <Route path="/accessibility" element={<Accessibility />} />
                <Route path="/contact" element={<Contact />} />
                <Route path="/waitlist" element={<Waitlist />} />
                <Route path="/invite" element={<Invite />} />
                <Route path="/invite/:token" element={<EventInvite />} />
              </Route>

              {/* AUTH ROUTES (Standalone - No Layout Wrapper) */}
              <Route path="/login" element={<Login />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/update-password" element={<UpdatePassword />} />
              {/* /signin retired (build #22) — one sign-in door: /login. */}
              <Route path="/signin" element={<Navigate to="/login" replace />} />
              {/* Sunset (2026-12-10): the old public sitter door
                  redirects to the one waitlist, Give Care selected
                  (see CaregiverInterestRedirect above). */}
              <Route path="/caregiver-interest" element={<CaregiverInterestRedirect />} />
              {/* Batch 4: the referral link's landing page — public
                  for the same public-door reason: the
                  person arriving has no account and must not meet a
                  sign-in wall. The submission lands as a pending
                  referral, invisible until the nanny joins and is
                  approved; nothing here creates an account. */}
              <Route path="/refer-a-caretaker" element={<ReferNanny />} />
              {/* Two-way referrals (2026-12-09): the family-referral
                  link's landing page — public for the same reason:
                  the family arriving has no account and must not
                  meet a sign-in wall. The token resolves to the
                  attribution the referring caregiver chose, and
                  the CTA carries it to the waitlist; nothing here
                  creates an account. */}
              <Route path="/join-family" element={<FamilyReferralLanding />} />
              <Route path="/auth/confirm" element={<AuthCallback />} />
              {/* Public shared care summary (build #39): no login —
                  the parent-created token is the key, and the payload
                  is curated server-side. */}
              <Route path="/shared-summary/:token" element={<SharedSummary />} />

              {/* ONBOARDING ROUTES */}
              <Route element={
                <ProtectedRoute>
                  <div className="min-h-screen flex flex-col">
                    <Header onboarding={true} />
                    <main id="main-content" className="flex-grow focus:outline-none" tabIndex={-1}>
                      <Outlet />
                    </main>
                    <Footer />
                  </div>
                </ProtectedRoute>
              }>
                <Route path="/onboarding" element={<Onboarding />} />
                <Route path="/verify" element={<VerificationGate />} />
              </Route>

              // ... (existing imports)

              // Inside Routes:


              {/* APP ROUTES (Authenticated) */}
              <Route element={<RequireAuth />}>
                <Route path="/admin-waitlist" element={<AdminWaitlist />} />
                <Route path="/admin-dashboard" element={<AdminDashboard />} />
                <Route path="/admin-matches" element={<AdminMatches />} />
                <Route element={<AppLayout consentStatus={consentStatus} />}>

                  {/* 1. Accessible Restricted Routes */}
                  <Route path="/settings" element={<Settings />} />
                  <Route path="/profile" element={<Profile />} />

                  {/* 2. Accessible Core App (Require Onboarding Complete) */}
                  <Route element={<RequireOnboardingComplete />}>

                    {/* V1 Village Home: The main authenticated post-login experience */}
                    <Route path="/village" element={<Dashboard />} />

                    {/* Core V1 Features */}
                    <Route path="/matches" element={<DiscoverGate />} /> {/* Discover pair (2026-12-03): Explore behind the family_explore flag; parked page while off */}
                    <Route path="/my-matches" element={<Matches />} /> {/* Matches Layer 1 (2026-12-08): the operator's introductions, behind the member_matches flag; its own route so the parked Discover pair above is untouched */}
                    <Route path="/discover" element={<DiscoverGate />} />
                    <Route path="/opportunities" element={<Opportunities />} /> {/* Sitter Opportunities tab — the page itself parks while the sitter_opportunities flag is off */}
                    <Route path="/connections" element={<Connections />} />
                    <Route path="/care-needs" element={<CareNeedsGate />} /> {/* Caregiver veto: caregiver-only members redirect to /opportunities */}
                    <Route path="/household-invite" element={<HouseholdInvite />} />
                    <Route path="/plan" element={<PlanSit />} />
                    <Route path="/jobs/:needId" element={<JobDetail />} />
                    <Route path="/sits/:id" element={<SitPage />} />
                    <Route path="/calendar" element={<CalendarPage />} />
                    {/* /posts retired (Batch 3): the legacy village board was
                        reachable by URL but linked from nowhere; its page
                        and its post modals are removed with it. */}
                    <Route path="/notifications" element={<NotificationsPage />} />
                    <Route path="/invite-friends" element={<InviteFriends />} />
                    <Route path="/messages" element={<MessagesInbox />} />
                    <Route path="/messages/:id" element={<Messages />} />
                    <Route path="/member/:id" element={<MemberProfile />} />
                    <Route path="/profile/:id" element={<ProfileRedirect />} />

                    {/* Redirects & Locks */}
                    <Route path="/dashboard" element={<Navigate to="/village" replace />} />

                    {/* Other routes */}
                    {/* <Route path="/build-your-village" element={<Navigate to="/village" replace />} /> */}

                  </Route>
                </Route>
              </Route>

              {/* ERROR / 404 - Must be last */}
              <Route element={<MarketingLayout />}>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </RouteErrorBoundary>
        </Suspense>
        <DevDebugPanel />
      </Router>
    </AuthProvider>
  );
}

export default App;

