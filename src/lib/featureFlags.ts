import { useEffect, useState } from 'react';
import { supabase } from './supabase';

// ── Product feature flags (discovery pair, 2026-12-03) ─────
// Flags live in public.feature_flags and are answered by the
// feature_enabled() RPC — the table itself is service-role
// only, and the RPC answers booleans only. Every read here
// FAILS CLOSED: signed out, RPC missing (an un-migrated
// database), a network error, or an unknown key all mean OFF.
// That is what makes a dark feature safe to ship: the new
// surfaces exist in the bundle but stay parked until an
// operator flips the row in SQL (see the note column on each
// flag row for the exact activation statement).

export type FeatureFlagKey = 'sitter_opportunities' | 'family_explore' | 'member_matches';

const cache = new Map<FeatureFlagKey, boolean>();
const inflight = new Map<FeatureFlagKey, Promise<boolean>>();

export function fetchFeatureFlag(key: FeatureFlagKey): Promise<boolean> {
    if (cache.has(key)) return Promise.resolve(cache.get(key) as boolean);
    const pending = inflight.get(key);
    if (pending) return pending;
    const p = (async () => {
        try {
            const { data, error } = await supabase.rpc('feature_enabled', { p_key: key });
            const on = !error && data === true;
            cache.set(key, on);
            return on;
        } catch {
            return false;
        } finally {
            inflight.delete(key);
        }
    })();
    inflight.set(key, p);
    return p;
}

// null while the answer is in flight — callers render their
// parked/loading state, never the live surface, until the
// flag has actually answered true.
export function useFeatureFlag(key: FeatureFlagKey): boolean | null {
    const [on, setOn] = useState<boolean | null>(() => (cache.has(key) ? (cache.get(key) as boolean) : null));
    useEffect(() => {
        let active = true;
        fetchFeatureFlag(key).then(v => { if (active) setOn(v); });
        return () => { active = false; };
    }, [key]);
    return on;
}
