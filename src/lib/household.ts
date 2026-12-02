import { supabase } from './supabase';

// Shared family record — data access (V2 Build A, stage 1).
//
// Kids and home facts are moving from the individual member row to ONE
// household record both parents edit (Build #21 design), so the two
// parents of the same children stop keeping two drifting copies.
// Stage 1 is the data layer only: the tables, RLS and these helpers
// exist, and the one real household (Breada + Christian, Kit linked) is
// backfilled — but NO page reads through here yet. Every surface still
// reads members/kids exactly as before; kids.user_id remains the
// ownership key until the stage-2 UI cutover re-keys reads to the
// household.
//
// Access is enforced by RLS, not by these helpers: household members
// read/write their household and its membership, household members can
// read the household's kids (kids_select_household), and a booking's
// caregiver/co-parent keep their existing sit-scoped kids access.

export interface Household {
    id: string;
    display_name: string | null;
    address: string | null;
    neighborhood: string | null;
    zip_code: string | null;
    has_parking: boolean | null;
    home_type: string | null;
    home_notes: string | null;
    home_terrain: string | null;
    home_allergies: string[] | null;
    home_allergy_notes: string | null;
    emergency_contact_name: string | null;
    emergency_contact_relationship: string | null;
    emergency_contact_phone: string | null;
    // Second emergency contact (wave 2) — the packet is no longer
    // one person deep.
    emergency_contact_2_name: string | null;
    emergency_contact_2_relationship: string | null;
    emergency_contact_2_phone: string | null;
    created_at: string;
    updated_at: string;
}

export type HouseholdRole = 'parent' | 'guardian' | 'other';

export interface HouseholdMember {
    household_id: string;
    member_id: string;
    role_in_household: HouseholdRole;
    is_admin: boolean;
    joined_at: string;
    // Display fields merged from the members row (may be absent if the
    // member row could not be read).
    first_name?: string | null;
    last_name?: string | null;
    photo_url?: string | null;
}

export interface HouseholdKid {
    id: string;
    household_id: string | null;
    user_id: string;
    name: string;
    first_name: string | null;
    last_name: string | null;
    birthday: string | null;
    birth_month: number | null;
    birth_year: number | null;
    gender: string | null;
    weight_range: string | null;
    allergies: string[] | null;
    allergy_notes: string | null;
    // Structured-allergy / G-J / feeding fields (migration
    // 20261201001400) — optional here: KID_COLUMNS does not select
    // them (see the note there); a caller that loads them separately
    // can attach them to this shape.
    allergy_details?: unknown;
    pediatrician_name?: string | null;
    pediatrician_phone?: string | null;
    medication_notes?: string | null;
    medication_location?: string | null;
    feeding_type?: string | null;
    feeding_notes?: string | null;
    special_needs: string | null;
    favorite_foods: string | null;
    nap_schedule: string | null;
    bedtime: string | null;
    daily_routines: string | null;
    personality_notes: string | null;
    leaving_house: string | null;
    notes: string | null;
}

const HOUSEHOLD_COLUMNS =
    'id, display_name, address, neighborhood, zip_code, has_parking, home_type, home_notes, home_terrain, home_allergies, home_allergy_notes, emergency_contact_name, emergency_contact_relationship, emergency_contact_phone, emergency_contact_2_name, emergency_contact_2_relationship, emergency_contact_2_phone, created_at, updated_at';

// NOTE: the structured-allergy / G-J / feeding columns (migration
// 20261201001400) are deliberately NOT in KID_COLUMNS — this list is
// a single shared select, and naming a not-yet-migrated column here
// would fail every household read. Surfaces that need the new
// fields read them in their own guarded query (the care page does).
const KID_COLUMNS =
    'id, household_id, user_id, name, first_name, last_name, birthday, birth_month, birth_year, gender, weight_range, allergies, allergy_notes, special_needs, favorite_foods, nap_schedule, bedtime, daily_routines, personality_notes, leaving_house, notes';

// The households the viewer belongs to (usually one; more than one is
// possible for blended families). Ordered oldest first so index 0 is
// the viewer's original household.
export async function fetchMyHouseholds(
    memberId: string,
): Promise<{ households: Household[]; error: string | null }> {
    const { data: links, error: linkError } = await supabase
        .from('household_members')
        .select('household_id, joined_at')
        .eq('member_id', memberId)
        .order('joined_at', { ascending: true });
    if (linkError) return { households: [], error: linkError.message };
    if (!links || links.length === 0) return { households: [], error: null };

    const { data, error } = await supabase
        .from('households')
        .select(HOUSEHOLD_COLUMNS)
        .in('id', links.map((l) => l.household_id));
    if (error) return { households: [], error: error.message };

    const byId = new Map((data ?? []).map((h) => [h.id, h as Household]));
    const households = links
        .map((l) => byId.get(l.household_id))
        .filter((h): h is Household => !!h);
    return { households, error: null };
}

// Everyone in a household, with display names merged from members.
export async function fetchHouseholdMembers(
    householdId: string,
): Promise<{ members: HouseholdMember[]; error: string | null }> {
    const { data, error } = await supabase
        .from('household_members')
        .select('household_id, member_id, role_in_household, is_admin, joined_at')
        .eq('household_id', householdId)
        .order('joined_at', { ascending: true });
    if (error) return { members: [], error: error.message };

    const rows = (data ?? []) as HouseholdMember[];
    if (rows.length === 0) return { members: rows, error: null };

    const { data: people } = await supabase
        .from('members_preview')
        .select('id, first_name, last_initial, avatar_url')
        .in('id', rows.map((r) => r.member_id));
    const byId = new Map((people ?? []).map((p) => [p.id, p]));
    for (const row of rows) {
        const person = byId.get(row.member_id);
        if (person) {
            row.first_name = person.first_name;
            row.last_name = person.last_initial;
            row.photo_url = person.avatar_url;
        }
    }
    return { members: rows, error: null };
}

// The household's children — the rows both parents will edit after the
// stage-2 cutover (today they are still maintained via kids.user_id).
export async function fetchHouseholdKids(
    householdId: string,
): Promise<{ kids: HouseholdKid[]; error: string | null }> {
    const { data, error } = await supabase
        .from('kids')
        .select(KID_COLUMNS)
        .eq('household_id', householdId)
        .order('created_at', { ascending: true });
    if (error) return { kids: [], error: error.message };
    return { kids: (data ?? []) as HouseholdKid[], error: null };
}

// The ids of everyone who shares a household with this member
// (excluding the member themself) — the build #29 share pickers use
// it for the default access level: household members default to
// 'full', everyone else to 'view'. Any read failure resolves to an
// empty set, so the default simply falls back to 'view'.
export async function fetchHouseholdCoMemberIds(memberId: string): Promise<Set<string>> {
    const ids = new Set<string>();
    try {
        const { households } = await fetchMyHouseholds(memberId);
        for (const household of households) {
            const { members } = await fetchHouseholdMembers(household.id);
            for (const m of members) {
                if (m.member_id !== memberId) ids.add(m.member_id);
            }
        }
    } catch { /* defaulting is a nicety — never block a share on it */ }
    return ids;
}

// Convenience bundle for the stage-2 surfaces: the viewer's first
// household with its members and kids in one call.
export async function fetchMyHouseholdBundle(memberId: string): Promise<{
    household: Household | null;
    members: HouseholdMember[];
    kids: HouseholdKid[];
    error: string | null;
}> {
    const { households, error } = await fetchMyHouseholds(memberId);
    if (error) return { household: null, members: [], kids: [], error };
    const household = households[0] ?? null;
    if (!household) return { household: null, members: [], kids: [], error: null };

    const [membersRes, kidsRes] = await Promise.all([
        fetchHouseholdMembers(household.id),
        fetchHouseholdKids(household.id),
    ]);
    return {
        household,
        members: membersRes.members,
        kids: kidsRes.kids,
        error: membersRes.error ?? kidsRes.error,
    };
}

// ── Household invites (build #30) ────────────────────────────────────
// Sharing care with someone outside your household also offers them
// a place in it: the share moment writes a pending invite (via the
// invite_to_household definer RPC, which owns every guard — caller
// has a household, invitee is not already in it), and the share email
// promotes it. Joining is ALWAYS the invitee's own tap on
// /household-invite; nothing here adds anyone automatically.

export interface HouseholdInvite {
    id: string;
    household_id: string;
    household_name: string | null;
    invited_member_id: string;
    invited_by: string;
    status: 'pending' | 'accepted' | 'declined';
    created_at: string;
    responded_at: string | null;
}

/** Offer `inviteeMemberId` a place in the CALLER's household.
 *  Resolves to the household when a pending invite exists for them
 *  afterwards (freshly written or already waiting), and to null when
 *  there is nothing to promote — the caller has no household, or the
 *  invitee already belongs to it. Never throws: a share must not
 *  fail because its promotion could not be prepared. */
export async function offerHouseholdInvite(
    inviteeMemberId: string,
): Promise<{ householdId: string; householdName: string | null } | null> {
    try {
        const { data, error } = await supabase.rpc('invite_to_household', {
            p_invited_member_id: inviteeMemberId,
        });
        if (error || !data || data.length === 0) return null;
        return { householdId: data[0].household_id, householdName: data[0].household_name ?? null };
    } catch {
        return null;
    }
}

/** The signed-in member's pending household invitations, oldest
 *  first — what /household-invite renders. */
export async function fetchMyPendingHouseholdInvites(
    memberId: string,
): Promise<{ invites: HouseholdInvite[]; error: string | null }> {
    const { data, error } = await supabase
        .from('household_invites')
        .select('id, household_id, household_name, invited_member_id, invited_by, status, created_at, responded_at')
        .eq('invited_member_id', memberId)
        .eq('status', 'pending')
        .order('created_at', { ascending: true });
    if (error) return { invites: [], error: error.message };
    return { invites: (data ?? []) as HouseholdInvite[], error: null };
}

export async function acceptHouseholdInvite(inviteId: string): Promise<{ error: string | null }> {
    const { error } = await supabase.rpc('accept_household_invite', { p_invite_id: inviteId });
    return { error: error ? error.message : null };
}

export async function declineHouseholdInvite(inviteId: string): Promise<{ error: string | null }> {
    const { error } = await supabase.rpc('decline_household_invite', { p_invite_id: inviteId });
    return { error: error ? error.message : null };
}
