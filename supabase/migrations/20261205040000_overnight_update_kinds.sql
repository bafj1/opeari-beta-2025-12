-- ============================================================================
-- Overnight / doula care updates (2026-12-05, Breada's approval):
-- the care-day update composer adapts to the kind of care. Overnight
-- and doula sessions post updates in kinds that describe a night with
-- a newborn, not a day of childcare:
--
--   'feed'     a feeding (breast, bottle, or both — the body says)
--   'sleep'    a sleep stretch
--   'settled'  the baby settled in
--   'resting'  mom is resting (the caretaker's quiet-hours note)
--
-- 'diaper', 'photo', 'note', 'arrival', 'summary' and 'urgent' are
-- shared with childcare and already allowed. This migration only
-- widens the sit_updates kind CHECK to admit the four new kinds —
-- additive, no data touched, no grants change. Childcare sessions
-- never post these kinds (their composer is unchanged), so every
-- existing row and render path is untouched.
--
-- Rehearsed on staging (kuqiukfyenuyxkwnttcb) 2026-12-05.
-- ============================================================================

alter table public.sit_updates
    drop constraint if exists sit_updates_kind_check;

alter table public.sit_updates
    add constraint sit_updates_kind_check
    check (kind = any (array[
        'arrival', 'photo', 'meal', 'nap', 'activity', 'note',
        'summary', 'diaper', 'urgent',
        'feed', 'sleep', 'settled', 'resting'
    ]));
