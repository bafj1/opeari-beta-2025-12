create or replace function public.confirm_care(p_sit_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.sits set family_confirmed_at = now()
    where id = p_sit_id and (family_member_id = auth.uid() or co_parent_member_id = auth.uid());
  update public.sits set caregiver_confirmed_at = now()
    where id = p_sit_id and caregiver_member_id = auth.uid();
end $$;
create or replace function public.save_care_reflection(p_sit_id uuid, p_stars integer, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.sits set family_stars = p_stars, family_reflection = p_text, family_reflection_at = now()
    where id = p_sit_id and (family_member_id = auth.uid() or co_parent_member_id = auth.uid());
  update public.sits set caregiver_stars = p_stars, caregiver_reflection = p_text, caregiver_reflection_at = now()
    where id = p_sit_id and caregiver_member_id = auth.uid();
end $$;
