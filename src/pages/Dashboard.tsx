import { useState, useEffect } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useLang } from '../lib/i18n'
import { onboardingLang } from '../lib/onboardingEsGate'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import OpeariLoader from '../components/ui/OpeariLoader'

import CaregiverDashboard from '../components/Dashboard/Caregiver/CaregiverDashboard'
import FamilyDashboard from '../components/Dashboard/NorthStar/FamilyDashboard'

// Helper to prevent infinite loading
const timeout = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export default function Dashboard() {
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [role, setRole] = useState<'family' | 'caregiver' | 'parent' | null>(null)
  const [resumeOnboarding, setResumeOnboarding] = useState(false)
  const resumeLang = onboardingLang(useLang()) // #148 resume card ONLY: pre-#148 Dashboard had no lang at all (child dashboards call useLang themselves), so no existing Spanish can regress here
  // Set-up-later resume (2026-12-11): skipped but not complete gets
  // a real way back from home; the draft itself lives on-device.
  useEffect(() => {
    if (!user?.id) return
    let live = true
    supabase.from('members').select('onboarding_skipped_at, onboarding_complete').eq('id', user.id).maybeSingle()
      .then(({ data, error }: any) => { if (live && !error) setResumeOnboarding(!!data?.onboarding_skipped_at && !data?.onboarding_complete) })
    return () => { live = false }
  }, [user?.id])
  const resumeBanner = resumeOnboarding ? (
    <div style={{ maxWidth: 960, margin: '16px auto 0', padding: '0 20px' }}>
      <Link to="/onboarding?step=0" style={{ display: 'block', background: '#FDEEE8', border: '1.5px solid #F8C3B3', borderRadius: 18, padding: '12px 16px', textDecoration: 'none', fontFamily: 'Inter, sans-serif' }}>
        <b style={{ color: '#17573F', fontSize: 14 }}>{resumeLang === 'es' ? 'Termina de configurar tu perfil' : 'Finish setting up your profile'}</b>
        <span style={{ display: 'block', color: '#546E5C', fontSize: 12.5, marginTop: 2 }}>{resumeLang === 'es' ? 'Retoma donde lo dejaste en este dispositivo.' : 'Pick up where you left off on this device.'}</span>
      </Link>
    </div>
  ) : null

  useEffect(() => {
    async function resolveIdentity() {
      if (!user) {
        setLoading(false);
        return;
      }

      if (import.meta.env.DEV) console.log('Dashboard: Resolving identity for', user.id);

      try {
        const dbPromise = supabase
          .from('members')
          .select('role, first_name, schedule')
          .eq('id', user.id)
          .single();

        const { data: member, error } = await Promise.race([
          dbPromise,
          timeout(2000).then(() => ({ data: null, error: { message: 'Timeout' } }))
        ]) as any;

        if (member) {
          if (import.meta.env.DEV) console.log('Dashboard: Identity Resolved', member);
          setRole(member.role as 'family' | 'caregiver');
        } else {
          if (error && error.message !== 'Timeout') console.error('Dashboard: Member fetch error', error);
          if (import.meta.env.DEV) console.warn('Dashboard: Member row missing locally, falling back to metadata');
          const metaRole = user.user_metadata?.intent === 'caregiver' ? 'caregiver' : 'family';
          setRole(metaRole);
        }
      } catch (err) {
        console.error('Dashboard: Exception', err);
        setRole('family');
      }

      setLoading(false);
    }

    resolveIdentity();
  }, [user?.id]);

  // Loading State
  if (loading && !role) {
    return (
      <div className="min-h-screen bg-[#d8f5e5] flex items-center justify-center">
        <OpeariLoader message="Loading your village..." />
      </div>
    );
  }

  // 1. Strict Routing based on DB Role
  const normalizedRole = (role ?? '').toLowerCase();
  if (normalizedRole.includes('caregiver')) {
    return <>{resumeBanner}<CaregiverDashboard /></>
  }

  // Fallback / Family -> North Star Dashboard
  if (role === 'family' || role === 'parent' || !role) {
    return <>{resumeBanner}<FamilyDashboard /></>
  } else {
    // Unknown
    return <Navigate to="/onboarding" replace />
  }
}