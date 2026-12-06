export interface CareNeed {
    id: string;
    member_id: string;
    name: string | null;
    is_active: boolean;
    care_type: string;
    also_open_to: string[];
    days_needed: string[];
    start_time: string | null;
    end_time: string | null;
    duration_type: 'ongoing' | 'short-term' | 'regular' | 'temporary' | 'one-time' | 'backup';
    start_date: string | null;
    end_date: string | null;
    status: string;
    created_at: string;
    updated_at: string;
    // Build #6: the last repost — the community feed orders by
    // coalesce(reposted_at, created_at) within tier + schedule fit,
    // so a repost refreshes this same row's visibility.
    reposted_at?: string | null;
    // Reliability build: stamped by the follow-up trigger when a
    // sitter-side cancellation or no-show reopened this need.
    reopened_at?: string | null;
    // Batch 2 (backups-first reopen): stamped by the same trigger
    // when the family's backups were asked first; community_opens_at
    // is when the wider community may start seeing the need (null
    // when the need is directed/shared rather than community).
    backups_asked_at?: string | null;
    community_opens_at?: string | null;

    // Round-2 request fields (additive columns, 2026-11-28)
    title?: string | null;
    kind?: string | null;
    mothers_helper?: boolean | null;
    hourly_rate?: number | string | null;
    children_display?: string | null;
    play_ideas?: string[] | null;
    cadence?: string | null;
    recur_count?: number | null;
    co_parent_member_id?: string | null;
    // Build #29: what the share lets the co-parent do — 'view'
    // (default), 'edit' or 'full'. Set by the creator, enforced by RLS.
    co_parent_access?: 'view' | 'edit' | 'full' | null;
    // Build #49: overnight is a modifier, not a kind — the flag plus
    // the suggested flat rate for the night.
    overnight?: boolean | null;
    overnight_rate?: number | string | null;
    // Chunk 2 (2026-11-30): how the rate was set — 'sitter' (her
    // profile rate is the term), 'budget' (the family's suggestion),
    // 'open' (no rate on the need; a caregiver proposes one when she
    // accepts and the family confirms). rate_basis is the nanny
    // framing: 'hourly' or 'monthly'.
    rate_mode?: 'sitter' | 'budget' | 'open' | null;
    rate_basis?: 'hourly' | 'monthly' | null;

    // Caretaker-services taxonomy (2026-12-05): which kind of care
    // this need is for — see src/lib/serviceKinds.ts. 'childcare'
    // is the stored default and covers every pre-taxonomy row;
    // non-childcare kinds are concierge-only (matched by hand,
    // never posted to the open board).
    service_type?: string | null;

    // Legacy / optional fields for backward compatibility
    area_bucket?: string | null;
    start_timeframe?: string | null;
    pay_band?: string | null;
    visibility?: string;
    notes_for_caregiver?: string | null;
}
