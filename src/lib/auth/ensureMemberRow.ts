import { supabase } from '../supabase';

// Consent versions, matched to the legal pages the signup flow links to:
// Terms of Use last updated November 28, 2026; Privacy Policy effective
// January 1, 2026. Bump these when the pages change.
export const TOS_VERSION = '2026-11-28';
export const PRIVACY_VERSION = '2026-01-01';

/**
 * Idempotent function to ensure a row exists in the 'members' table for the current authenticated user.
 * Runs minimal insertion only if the row is missing.
 * Canonical Roles: 'family' | 'caregiver'
 *
 * CONSENT: this insert is the single point where a members row is created,
 * so it is also where consent is recorded — a new member row is stamped
 * with the time and the Terms / Privacy versions in force. The signup
 * surfaces (waitlist form, onboarding account step) show the agreement
 * line with links to both pages. Existing rows are never back-stamped.
 *
 * THE GATE (Build #1): member creation is approval-gated at the data
 * layer. When no row exists, this asks the server first —
 * ensure_member_from_approval() creates the row ONLY when an
 * approval is on file for this person (waitlist approval, an event
 * invite addressed to them, the existing-member backfill) and
 * answers 'pending' otherwise, creating nothing. A 'pending' answer
 * returns { success: false, pending: true } and AuthContext shows
 * the awaiting-approval screen. The direct upsert below survives
 * ONLY as the pre-migration fallback: it runs when the RPC does not
 * exist yet (PGRST202), so this client keeps working until the
 * Build #1 migration lands — after which the members INSERT policy
 * itself refuses unapproved rows.
 */
export async function ensureMemberRow() {
    try {
        // 1. Get current user
        const { data: { user }, error: authError } = await supabase.auth.getUser();

        if (authError || !user || !user.email) {
            console.error('ensureMemberRow: No authenticated user or EMAIL found.');
            return { success: false, error: authError || new Error('No user or email') };
        }

        const userId = user.id;
        const email = user.email;
        const metadata = user.user_metadata || {};

        // 2. Check if row exists first (Idempotency)
        const { data: existingMember } = await supabase
            .from('members')
            .select('email, role')
            .eq('id', userId)
            .maybeSingle();

        if (existingMember) {
            // Row exists. Check if we need to backfill email.
            if (!existingMember.email && email) {
                console.log('ensureMemberRow: Backfilling missing email');
                await supabase.from('members').update({ email }).eq('id', userId);
            }
            // Otherwise, we are good. Do NOT update simple timestamp.
            return { success: true, role: existingMember.role };
        }

        // 3. If we get here, row is missing. Ask the gate first
        // (Build #1): the server creates the row only for an
        // approved person.
        const { data: gateResult, error: gateError } = await supabase
            .rpc('ensure_member_from_approval');

        if (!gateError && (gateResult === 'created' || gateResult === 'member')) {
            const { data: gatedMember } = await supabase
                .from('members')
                .select('email, role')
                .eq('id', userId)
                .maybeSingle();
            if (gatedMember) {
                return { success: true, role: gatedMember.role };
            }
            // The gate said the row exists but the read missed it —
            // fall through to the legacy path rather than strand the
            // member on a contradiction.
        } else if (!gateError && gateResult === 'pending') {
            console.log('ensureMemberRow: No approval on file — member row not created (pending approval).');
            return { success: false, pending: true, error: new Error('Account awaiting approval') };
        } else if (gateError && gateError.code !== 'PGRST202') {
            // The gate exists but failed — do NOT fall back to a
            // direct insert; that would reopen the gate on any RPC
            // error. PGRST202 (function not in the schema cache yet)
            // is the one pre-migration case that falls through.
            console.error('ensureMemberRow: Approval gate check failed:', gateError);
            return { success: false, error: gateError };
        }

        // 4. Pre-migration fallback: proceed with default creation logic.

        // Determine Defaults (Canonical Only)

        // Check if caregiver profile exists (Source of Truth for Role)
        const { data: caregiverProfile } = await supabase
            .from('caregiver_profiles')
            .select('id')
            .eq('user_id', userId)
            .maybeSingle();

        const hasCaregiverProfile = !!caregiverProfile;

        // Role Logic
        const rawIntent = metadata.intent;
        let role = 'family'; // Default
        if (hasCaregiverProfile) {
            role = 'caregiver';
        } else if (rawIntent === 'caregiver' || rawIntent === 'providing') {
            role = 'caregiver';
        }

        // Name Logic
        let firstName = metadata.first_name || '';
        let lastName = metadata.last_name || '';

        if (!firstName && metadata.full_name) {
            const parts = metadata.full_name.trim().split(' ');
            firstName = parts[0];
            if (parts.length > 1) {
                lastName = parts.slice(1).join(' ');
            }
        }

        // Zip Code: Strict - No defaults like '00000'
        const zipCode = metadata.zip_code || null;

        const consentAt = new Date().toISOString();
        const payload = {
            id: userId,
            email: email,
            first_name: firstName || 'New',
            last_name: lastName || 'Member',
            role: role,
            onboarding_complete: false,
            zip_code: zipCode,
            tos_accepted_at: consentAt,
            tos_version: TOS_VERSION,
            privacy_accepted_at: consentAt,
            privacy_version: PRIVACY_VERSION,
            liability_acknowledged_at: consentAt
            // REMOVED: updated_at to avoid feedback loops
        };

        console.log('ensureMemberRow: INSERTING new member row', { id: userId, role });

        // 5. Insert (using Upsert to be safe against race conditions)
        const { error: upsertError } = await supabase
            .from('members')
            .upsert(payload, { onConflict: 'id' });

        if (upsertError) {
            // 409 Conflict / duplicate key means row was created by a concurrent call — that's OK
            if (upsertError.code === '23505' || upsertError.message?.includes('duplicate') || upsertError.message?.includes('conflict')) {
                console.log('ensureMemberRow: Row created by concurrent call, treating as success');
                return { success: true, role };
            }
            console.error('ensureMemberRow: Error inserting row:', upsertError);
            // Fallback check using maybeSingle instead of single
            const { error: fetchError } = await supabase.from('members').select('id').eq('id', userId).maybeSingle();
            if (fetchError) throw upsertError;
        }

        return { success: true, role };

    } catch (error) {
        console.error('ensureMemberRow: Unexpected error:', error);
        return { success: false, error };
    }
}
