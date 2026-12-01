import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import type { CareNeed } from '../types/careNeed';
import { useViewer } from './useViewer';

// Sanitize empty date/time strings to null for PostgreSQL
function sanitizeDateFields(data: Record<string, any>): Record<string, any> {
    const result = { ...data };
    ['start_date', 'end_date', 'start_time', 'end_time'].forEach(field => {
        if (result[field] === '' || result[field] === undefined) {
            result[field] = null;
        }
    });
    return result;
}

export function useCareNeeds() {
    const { viewer } = useViewer();
    const [careNeeds, setCareNeeds] = useState<CareNeed[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);

    const fetchCareNeeds = useCallback(async () => {
        if (!viewer?.member?.id) return;

        setIsLoading(true);
        setError(null);
        try {
            const { data, error } = await supabase
                .from('care_needs')
                .select('*')
                .eq('member_id', viewer.member.id)
                .order('created_at', { ascending: false });

            if (error) throw error;
            // Archived needs (wave 1) leave every active list — the
            // row, its bookings and their care records all survive.
            setCareNeeds((data || []).filter(need => need.status !== 'archived'));
        } catch (err: any) {
            console.error('Error fetching care needs:', err);
            setError(err);
        } finally {
            setIsLoading(false);
        }
    }, [viewer?.member?.id]);

    useEffect(() => {
        fetchCareNeeds();
    }, [fetchCareNeeds]);

    const createCareNeed = async (careNeedData: Partial<CareNeed>) => {
        if (!viewer?.member?.id) return null;

        try {
            const sanitized = sanitizeDateFields({
                ...careNeedData,
                member_id: viewer.member.id,
                status: 'open',
                is_active: true
            });
            const { data, error } = await supabase
                .from('care_needs')
                .insert(sanitized)
                .select()
                .single();

            if (error) throw error;

            setCareNeeds(prev => [data, ...prev]);
            return data;
        } catch (err: any) {
            console.error('Error creating care need:', err);
            throw err;
        }
    };

    const updateCareNeed = async (id: string, updates: Partial<CareNeed>) => {
        try {
            const sanitized = sanitizeDateFields({ ...updates, updated_at: new Date().toISOString() });
            const { data, error } = await supabase
                .from('care_needs')
                .update(sanitized)
                .eq('id', id)
                .select()
                .single();

            if (error) throw error;

            setCareNeeds(prev => prev.map(need => need.id === id ? data : need));
            return data;
        } catch (err: any) {
            console.error('Error updating care need:', err);
            throw err;
        }
    };

    // Wave 1: archive — the safe alternative to delete for a need
    // that has bookings. Deleting a care_needs row cascade-deletes
    // its sits and their whole care record; archiving changes only
    // the need's status, tells each booked caregiver, and takes the
    // need out of the active lists. Until the wave-1 migration lands
    // the status update is rejected by the status CHECK, the error
    // surfaces, and nothing is destroyed — the fail-soft direction.
    const archiveCareNeed = async (id: string) => {
        // Who is booked on this need? Read first, while the need is
        // in its current state (the sits rows survive either way).
        const { data: sitRows } = await supabase
            .from('sits')
            .select('caregiver_member_id')
            .eq('care_need_id', id);
        const caregiverIds = Array.from(new Set(
            (sitRows || []).map(s => s.caregiver_member_id).filter(Boolean)
        ));

        const { data, error } = await supabase
            .from('care_needs')
            .update({ status: 'archived', updated_at: new Date().toISOString() })
            .eq('id', id)
            .select()
            .single();

        if (error) throw error;

        // Tell each booked caregiver. Best-effort: the archive has
        // landed, and a missed note must not unpick it.
        if (viewer?.member?.id && caregiverIds.length > 0) {
            const rows = caregiverIds.map(cid => ({
                user_id: cid,
                type: 'care_need',
                title: 'A childcare request was archived',
                body: 'The family archived this childcare request. The booking and its care record stay saved — message the family in the app if you need anything.',
                from_user_id: viewer.member.id,
                care_need_id: id,
                link: '/village',
            }));
            const { error: notifError } = await supabase.from('notifications').insert(rows);
            if (notifError) console.error('Error notifying caregivers of archive:', notifError);
        }

        setCareNeeds(prev => prev.filter(need => need.id !== id));
        return data;
    };

    // Logical delete - just set is_active to false or delete row?
    // User request mentions "Delete" action. Let's assume hard delete for now or status update.
    // Based on "Mark complete" vs "Delete", "Delete" usually implies removal.
    const deleteCareNeed = async (id: string) => {
        try {
            const { error } = await supabase
                .from('care_needs')
                .delete()
                .eq('id', id);

            if (error) throw error;

            setCareNeeds(prev => prev.filter(need => need.id !== id));
        } catch (err: any) {
            console.error('Error deleting care need:', err);
            throw err;
        }
    };

    return {
        careNeeds,
        isLoading,
        error,
        refetch: fetchCareNeeds,
        createCareNeed,
        updateCareNeed,
        archiveCareNeed,
        deleteCareNeed
    };
}
